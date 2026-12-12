import { createHash } from 'node:crypto';
import { Script, createContext } from 'node:vm';
import { prepareMatch, planMatch } from './match-operation.mjs';

export const projectId = 'demo-suu-fc-development';
const sourceHash = 'ac8a571831efeb5d16ff5ec58c5948299eb4f1a29f01d50bdb48aa974d03e792';
const digest = value => createHash('sha256').update(value).digest('hex');
export function createMatchServer({ db, verifyIdToken, legacySource, now = Date.now }) {
    if (db.projectId !== projectId || !/^127\.0\.0\.1:\d+$/.test(process.env.FIRESTORE_EMULATOR_HOST ?? '')) {
        throw new Error('The match server requires the local DEV Firestore emulator.');
    }
    if (digest(legacySource) !== sourceHash) throw new Error('Expected the audited private Code V3.1 source.');

    // Run the audited rules with an in-memory adapter for the legacy Sheets entry points.
    const legacy = new Script(legacySource, { filename: 'Code_V3.1.gs' });
    const bridge = new Script(`
        ss_ = () => ({getSheetByName: () => ({})});
        readRow_ = () => ({matches: [record.match], revision: record.revision});
        persistLeagueV51_ = (_ss, _sheet, saved) => ({ok: true, data: saved});
        globalThis.domain = {
            checkMatchPermission_, normalizeMatchV51_, mergeValue_, validateState_,
            timerAction_, canonical_, equal_, clone_
        };
    `);

    function domainFor(record, at) {
        const context = createContext({ record: structuredClone(record), Date: class extends Date { static now() { return at; } } });
        legacy.runInContext(context);
        bridge.runInContext(context);
        return context.domain;
    }

    return async function submit(token, input) {
        const actor = await verifyIdToken(token);
        if (Buffer.byteLength(JSON.stringify(input)) > 110000) throw Object.assign(new Error('Invalid command.'), { code: 'VALIDATION' });
        const prepared = prepareMatch(actor, input, projectId, digest);
        return db.runTransaction(async transaction => {
            const snapshots = await transaction.getAll(...prepared.paths.map(path => db.doc(path)));
            const tx = {
                create: (path, data) => transaction.create(db.doc(path), data),
                set: (path, data) => transaction.set(db.doc(path), data)
            };
            return planMatch({ actor, input, prepared, documents: snapshots.map(snapshot => snapshot.data()),
                tx, at: now(), domainFor, digest });
        });
    };
}
