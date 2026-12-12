import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { defaultBackend, openFirebaseDevelopment, elapsedMilliseconds } from '../backend.mjs';

const require = createRequire((process.env.FIREBASE_TEST_DEPS ?? new URL('.', import.meta.url).pathname) + '/package.json');
const sdk = require('firebase/firestore');
const { assertFails, initializeTestEnvironment } = require('@firebase/rules-unit-testing');
const devId = 'demo-suu-fc-development';
const prodId = 'demo-suu-fc-production';
const rules = await readFile(new URL('../firestore.rules', import.meta.url), 'utf8');

test('default backend and project boundaries before loading any SDK', async () => {
    assert.equal(defaultBackend, 'apps-script');
    const load = () => assert.fail('Remote SDK must not load');
    const config = { projectId: 'suu-fc-development', apiKey: 'fixture', appId: 'fixture' };
    await assert.rejects(openFirebaseDevelopment(config, { hostname: 'football.suu.mn', load }), /local only/);
    await assert.rejects(openFirebaseDevelopment({ ...config, projectId: 'suu-fc-production' }, { hostname: 'localhost', load }), /development/);
});

test('clock derives elapsed time from timestamps with no per-second writes', () => {
    const stamp = ms => sdk.Timestamp.fromMillis(ms);
    const clock = { halfSeconds: 60, elapsedMs: 1000, runningSince: stamp(3000), pausedAt: stamp(5000) };
    assert.equal(elapsedMilliseconds(clock, 10000), 3000);
    assert.equal(elapsedMilliseconds({ ...clock, pausedAt: null }, 10000), 8000);
    assert.equal(elapsedMilliseconds({ ...clock, pausedAt: null }, 100000), 60000);
});

test('Firestore rules, transactions, receipts and project isolation', async t => {
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8180', 'Loopback emulator required');
    const dev = await initializeTestEnvironment({ projectId: devId, firestore: { rules } });
    t.after(() => dev.cleanup());
    const prod = await initializeTestEnvironment({ projectId: prodId, firestore: { rules } });
    t.after(() => prod.cleanup());

    await Promise.all([dev.clearFirestore(), prod.clearFirestore()]);
    await dev.withSecurityRulesDisabled(async context => {
        const db = context.firestore();
        const seed = (path, data) => sdk.setDoc(sdk.doc(db, path), data);
        const match = { status: 'upcoming', revision: 0, homeScore: 0, awayScore: 0, finishedAt: null,
            clock: { halfSeconds: 480, elapsedMs: 0, runningSince: null, pausedAt: null } };
        await Promise.all([
            seed('league/public', { revision: 1 }),
            seed('matches/live', match),
            seed('matches/expired', { ...match, status: 'finished', finishedAt: sdk.Timestamp.fromMillis(Date.now()-13*3600000) }),
            seed('matches/recent', { ...match, status: 'finished', finishedAt: sdk.Timestamp.fromMillis(Date.now()-3600000) }),
            seed('adminRoles/scorer', { role: 'scoreadmin' }),
            seed('adminRoles/owner', { role: 'superadmin' }),
            seed('archives/a', { source: 'fixture' }),
            seed('newsDrafts/a', { title: 'fixture' })
        ]);
    });

    const anon = dev.unauthenticatedContext().firestore();
    const member = dev.authenticatedContext('member').firestore();
    const score = dev.authenticatedContext('scorer').firestore();
    const secondTab = dev.authenticatedContext('scorer').firestore();
    const owner = dev.authenticatedContext('owner').firestore();
    const get = (db, path) => sdk.getDocFromServer(sdk.doc(db, path));
    const put = (db, path, data) => sdk.setDoc(sdk.doc(db, path), data);
    const getResult = await get(anon, 'league/public');
    assert.equal(getResult.data().revision, 1);
    assert.equal((await get(anon, 'matches/live')).data().revision, 0);
    await assertFails(put(anon, 'league/public', { revision: 2 }));
    await assertFails(put(member, 'adminRoles/member', { role: 'superadmin' }));
    await assertFails(put(score, 'adminRoles/scorer', { role: 'superadmin' }));
    await assertFails(put(owner, 'adminRoles/owner2', { role: 'superadmin' }));
    await assertFails(put(score, 'newsDrafts/b', {}));
    await put(owner, 'newsDrafts/b', { title: 'owner draft' });
    for (const target of ['archives/a', 'newsDrafts/a']) {
        await assertFails(get(anon, target));
        await assertFails(get(score, target));
        assert.ok((await get(owner, target)).exists());
    }
    for (const db of [anon, member, score, owner]) {
        await assertFails(sdk.updateDoc(sdk.doc(db, 'matches/live'), { revision: 1, status: 'live' }));
        await assertFails(put(db, 'matches/live/writers/scorer/saves/forged', { outcome: 'applied' }));
        await assertFails(put(db, 'devMatches/fake', { revision: 1 }));
    }
    const forged = sdk.writeBatch(score);
    forged.update(sdk.doc(score, 'matches/live'), { revision: 1, status: 'live', lastSaveId: 'paired' });
    forged.set(sdk.doc(score, 'matches/live/writers/scorer/saves/paired'), { outcome: 'applied' });
    await assertFails(forged.commit());
    assert.equal((await get(anon, 'matches/live')).data().revision, 0);

    const other = prod.authenticatedContext('scorer').firestore();
    assert.equal((await get(other, 'league/public')).exists(), false);
    assert.equal((await get(other, 'adminRoles/scorer')).exists(), false);
    await assertFails(put(other, 'newsDrafts/isolated', {}));
});

test('one active match listener sleeps while hidden and detaches after FT', async t => {
    const { watchActiveMatch } = await import('../backend.mjs');
    const env = await initializeTestEnvironment({ projectId: devId, firestore: { rules } });
    t.after(() => env.cleanup());
    const matchId = 'watch_fixture';
    const write = (revision,status) => env.withSecurityRulesDisabled(ctx =>
        sdk.setDoc(sdk.doc(ctx.firestore(),'devMatches',matchId),{revision,match:{status}}));
    await write(1,'live');
    const visibility = new EventTarget();
    const seen = [];
    let attached = 0, detached = 0;
    const instrumented = { ...sdk, onSnapshot(...args) {
        attached++;
        const stop = sdk.onSnapshot(...args);
        return () => { detached++; stop(); };
    } };
    const stop = watchActiveMatch(instrumented,env.unauthenticatedContext().firestore(),matchId,s => seen.push(s?.revision),assert.fail,visibility);
    t.after(stop);
    await t.waitFor(() => assert.ok(seen.includes(1)));
    visibility.hidden = true;
    visibility.dispatchEvent(new Event('visibilitychange'));
    await write(2,'live');
    assert.ok(!seen.includes(2));
    visibility.hidden = false;
    visibility.dispatchEvent(new Event('visibilitychange'));
    await t.waitFor(() => assert.ok(seen.includes(2)));
    await write(3,'finished');
    await t.waitFor(() => assert.ok(seen.includes(3)));
    await t.waitFor(() => assert.equal(detached, 2));
    await write(4,'live');
    visibility.dispatchEvent(new Event('visibilitychange'));
    assert.equal(attached, 2);
    assert.ok(!seen.includes(4));
});
