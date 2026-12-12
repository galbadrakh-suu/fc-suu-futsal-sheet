import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createMatchServer, projectId } from '../match-server.mjs';

const require = createRequire((process.env.FIREBASE_TEST_DEPS ?? new URL('.', import.meta.url).pathname) + '/package.json');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const sdk = require('firebase/firestore');
const { assertFails, initializeTestEnvironment } = require('@firebase/rules-unit-testing');

test('trusted match commands against the local Firestore emulator', async t => {
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8180');
    const env = await initializeTestEnvironment({ projectId, firestore: {
        rules: await readFile(new URL('../firestore.rules', import.meta.url), 'utf8')
    } });
    t.after(() => env.cleanup());
    const app = initializeApp({ projectId });
    t.after(() => deleteApp(app));
    const db = getFirestore(app);
    const tick = 12 * 3600000;
    let now = Date.UTC(2026, 11, 12, 8);
    const legacySource = await readFile(process.env.SUU_LEGACY_SOURCE, 'utf8');
    const token = (uid, aud = projectId, provider = 'password', emailVerified = true) =>
        ({ uid, sub: uid, aud, iss: 'https://securetoken.google.com/'+aud, email_verified: emailVerified, firebase: { sign_in_provider: provider } });
    const tokens = {
        score: token('score'), owner: token('owner', projectId, 'google.com'), member: token('member'),
        foreign: token('score', 'demo-suu-fc-production'), unverified: token('score', projectId, 'password', false)
    };
    const submit = createMatchServer({ db, legacySource, now: () => now, verifyIdToken: async key => {
        if (!tokens[key]) throw Object.assign(new Error('Unknown token'), { code: 'AUTH' });
        return tokens[key];
    } });
    const call = (command, rev, fields = {}, uid = 'score', matchId = 'm1') =>
        submit(uid, { matchId, saveId: fields.saveId ?? command+'_'+rev, baseRevision: rev, command, ...fields });
    const rejects = (operation, code) => assert.rejects(operation, error => error.code === code || error.name === code);
    const seed = match => ({ status:'upcoming', round:1, time:'19:00', homeTeamId:'t1', awayTeamId:'t2',
        homeScore:0, awayScore:0, goals:[], cards:[], ...match });
    const goal = (id, extra = {}) => ({ id, creditedTeamId:'t1', playerId:'one', isOwnGoal:false, ...extra });
    const record = id => db.doc('devMatches/'+id);
    await env.clearFirestore();
    await Promise.all([
        db.doc('league/public').set({
            teams: [1,2,3,4].map(n => ({ id:'t'+n, name:'Team '+n, captain:'', emoji:'' })),
            players: [['one','t1'],['two','t1'],['three','t2']].map(([id, teamId]) => ({ id, teamId, name:id, number:'1', position:'' })),
            rounds: [{ round:1, title:'Round', dateISO:'2026-12-12', dateLabel:'12/12', resting:'' }]
        }),
        db.doc('adminRoles/score').set({ role:'scoreadmin' }),
        db.doc('adminRoles/owner').set({ role:'superadmin' }),
        ...['m1','merge'].map(id => record(id).set({ match:seed({ id }), revision:0 }))
    ]);

    const anon = env.unauthenticatedContext().firestore();
    const score = env.authenticatedContext('score').firestore();
    const owner = env.authenticatedContext('owner').firestore();
    assert.equal((await sdk.getDoc(sdk.doc(anon, 'devMatches/m1'))).data().revision, 0);
    await assertFails(sdk.updateDoc(sdk.doc(score,'devMatches/m1'), { revision: 99 }));
    await assertFails(sdk.updateDoc(sdk.doc(owner,'devMatches/m1'), { revision: 99 }));
    await assertFails(sdk.setDoc(sdk.doc(score,'adminRoles/score'), { role: 'superadmin' }));
    await rejects(call('start',0,{halfMinutes:8,clockVersion:0},'member'), 'FORBIDDEN');
    await rejects(call('start',0,{halfMinutes:8,clockVersion:0},'foreign'), 'AUTH');
    await rejects(call('start',0,{halfMinutes:8,clockVersion:0},'unverified'), 'AUTH');
    await rejects(call('save',0,{patch:{ time:'19:05' }}), 'FORBIDDEN');
    await rejects(call('finish',0,{clockVersion:0}), 'TIMER_STATE');

    const start = {halfMinutes:8,clockVersion:0};
    assert.equal((await call('start',0,start)).match.clock.phase,'first');
    assert.equal((await call('start',0,start)).revision,1);
    await rejects(call('start',0,{...start,halfMinutes:9}), 'SAVE_ID_REUSED');
    now += 4000;
    assert.equal((await call('pause',1,{clockVersion:1})).match.clock.elapsedMs,4000);
    assert.equal((await call('resume',2,{clockVersion:2})).match.clock.runningSince,now);
    assert.equal((await call('restart',3,{clockVersion:3})).match.clock.elapsedMs,0);
    assert.equal((await call('reset',4,{clockVersion:4})).match.status,'upcoming');
    await call('start',5,{halfMinutes:8,clockVersion:5});
    now += 12000;
    const goals = [
        goal('g1',{assistPlayerId:'two',half:1,halfElapsedSeconds:5}),
        goal('g2',{playerId:'three',isOwnGoal:true}),
        goal('g3',{goalType:'penalty'}), goal('g4',{goalType:'freekick'})
    ];
    const cards = [
        {id:'c1',teamId:'t1',playerId:'two',type:'yellow'}, {id:'c2',teamId:'t2',playerId:'three',type:'red'}
    ];
    await rejects(call('save',6,{patch:{goals:[goal('bad',{goalType:'penalty',assistPlayerId:'two'})]}}),'ValidationError');
    await rejects(call('save',6,{patch:{goals:[goal('future',{half:1,halfElapsedSeconds:20})]}}),'ValidationError');
    await rejects(call('save',6,{patch:{cards:[{...cards[0],teamId:'t2'}]}}),'ValidationError');
    const saved = await call('save',6,{patch:{goals,cards}});
    assert.equal(saved.match.homeScore,4);
    assert.equal(saved.match.goals.find(g=>g.id==='g1').assistPlayerId,'two');
    assert.equal(saved.match.goals.find(g=>g.id==='g2').isOwnGoal,true);
    assert.equal(saved.match.goals.find(g=>g.id==='g3').assistPlayerId,null);
    await rejects(call('reset',7,{clockVersion:6}), 'TIMER_RESET_PROTECTED');
    await rejects(call('restart',7,{clockVersion:6}), 'TIMER_EVENT_CONFLICT');
    assert.equal((await call('halfTime',7,{clockVersion:6})).match.clock.firstHalfEnd,12);
    await call('secondHalf',8,{clockVersion:7});
    now += 9000;
    const finished = await call('finish',9,{clockVersion:8});
    assert.equal(finished.match.finishedAt,now);
    assert.equal(finished.match.clock.secondHalfEnd,9);
    now += tick;
    await rejects(call('reopen',10,{clockVersion:9}), 'MATCH_LOCKED');
    await rejects(call('save',10,{patch:{cards:[]}}), 'MATCH_LOCKED');
    assert.equal((await call('reopen',10,{clockVersion:9},'owner')).match.finishedAt,finished.match.finishedAt);
    assert.equal((await call('save',11,{patch:{goals:[],cards:[]}},'owner')).match.homeScore,0);

    const race = [
        call('save',0,{saveId:'schedule',patch:{time:'19:15'}},'owner','merge'),
        call('save',0,{saveId:'score',patch:{status:'live',homeScore:2}},'score','merge')
    ];
    assert.ok((await Promise.all(race)).every(result=>result.ok));
    const merged = (await record('merge').get()).data();
    assert.equal(merged.match.time,'19:15');
    assert.equal(merged.match.homeScore,2);
    assert.equal(merged.revision,2);
    const conflicting = {saveId:'conflict',patch:{status:'live',homeScore:3}};
    const conflict = await call('save',0,conflicting,'score','merge');
    assert.equal(conflict.code,'CONFLICT');
    assert.deepEqual(await call('save',0,conflicting,'score','merge'),conflict);
    const archivePath = 'devMatchArchives/'+conflict.archiveId;
    await assertFails(sdk.getDoc(sdk.doc(anon, archivePath)));
    await assertFails(sdk.getDoc(sdk.doc(score, archivePath)));
    assert.equal((await sdk.getDoc(sdk.doc(owner, archivePath))).data().proposed.homeScore,3);
    assert.equal((await record('merge').get()).data().revision,2);
    const duplicate = {saveId:'same_request',patch:{homeScore:4}};
    const repeated = await Promise.all([
        call('save',2,duplicate,'score','merge'), call('save',2,duplicate,'score','merge')
    ]);
    assert.deepEqual(repeated[0], repeated[1]);
    assert.equal((await record('merge').get()).data().revision,3);
});
