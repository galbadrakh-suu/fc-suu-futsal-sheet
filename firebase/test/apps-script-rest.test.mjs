import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { createContext, runInContext } from 'node:vm';

const require = createRequire((process.env.FIREBASE_TEST_DEPS ?? new URL('.', import.meta.url).pathname) + '/package.json');
const { initializeApp, deleteApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');

test('Apps Script bundle uses Firestore REST and sanitizes token failures', async t => {
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST, '127.0.0.1:8180');
    const bundle = await readFile(process.env.SUU_DEV_SCRIPT_BUNDLE, 'utf8');
    const app = initializeApp({ projectId:'demo-suu-fc-development' });
    t.after(() => deleteApp(app));
    const db = getFirestore(app);
    const id = 'rest_fixture_' + Date.now();
    const uid = id;
    await Promise.all([
        db.doc('adminRoles/'+uid).set({role:'scoreadmin'}),
        db.doc('devMatches/'+id).set({revision:0,match:{id,status:'upcoming',homeScore:0,awayScore:0,goals:[],cards:[]}})
    ]);
    const seconds = Math.floor(Date.now()/1000);
    const marker = 'fixtureSignature';
    const token = 'header.'+Buffer.from(JSON.stringify({
        aud:'suu-fc-development',iss:'https://securetoken.google.com/suu-fc-development',sub:uid,
        exp:seconds+300,iat:seconds,auth_time:seconds,email_verified:true,firebase:{sign_in_provider:'password'}
    })).toString('base64url')+'.'+marker;
    const reply = (code, json) => ({ getResponseCode:() => code, getContentText:() => json });
    const mock = createContext({
        PropertiesService:{getScriptProperties:() => ({getProperty:() => 'fixture-web-key'})},
        ScriptApp:{getOAuthToken:() => 'fixture-iam-token'},
        ContentService:{MimeType:{JSON:'json'}, createTextOutput:text => ({setMimeType:() => text})},
        Utilities:{
            Charset:{UTF_8:'UTF-8'}, DigestAlgorithm:{SHA_256:'SHA-256'},
            computeDigest:(_algorithm,value) => [...createHash('sha256').update(value).digest()],
            base64DecodeWebSafe:base64 => Buffer.from(base64,'base64url'),
            newBlob:value => ({getBytes:() => Buffer.from(value),getDataAsString:() => Buffer.from(value).toString()}),
            sleep:() => {}
        },
        UrlFetchApp:{fetch(url, options) {
            assert.equal(options.followRedirects, false);
            assert.ok(!url.includes(marker) && !url.includes('fixture-iam-token'));
            if (url.startsWith('https://identitytoolkit.googleapis.com/')) {
                assert.equal(JSON.parse(options.payload).idToken, token);
                return reply(200, JSON.stringify({ users:[{localId:uid,emailVerified:true,validSince:String(seconds)}] }));
            }
            assert.match(url, /^https:\/\/firestore\.googleapis\.com\/v1\/projects\/suu-fc-development\//);
            assert.equal(options.headers.Authorization, 'Bearer fixture-iam-token');
            const wire = options.payload.replaceAll('projects/suu-fc-development/', 'projects/demo-suu-fc-development/');
            const local = url.replace('https://firestore.googleapis.com','http://127.0.0.1:8180')
                .replace('projects/suu-fc-development/', 'projects/demo-suu-fc-development/');
            const response = spawnSync('curl',['-sS','--max-time','12','-H','Authorization: Bearer owner',
                '-H','Content-Type: application/json','--data-binary','@-','-w','\n%{http_code}',local], {input:wire,encoding:'utf8'});
            assert.equal(response.status,0);
            const end=response.stdout.lastIndexOf('\n');
            return reply(Number(response.stdout.slice(end+1)), response.stdout.slice(0,end)
                .replaceAll('projects/demo-suu-fc-development/', 'projects/suu-fc-development/'));
        }}
    });
    runInContext(bundle,mock);
    const send=(input, idToken=token, queryString='') => JSON.parse(mock.doPost({
        queryString,postData:{type:'text/plain',contents:JSON.stringify({idToken,input})}
    }));
    const start={matchId:id,saveId:'rest_start',baseRevision:0,command:'start',clockVersion:0,halfMinutes:8};
    const first=send(start);
    assert.equal(first.ok,true,JSON.stringify(first));
    assert.equal(first.match.clock.phase,'first');
    assert.deepEqual(send(start),first);
    assert.deepEqual(send({...start,halfMinutes:9}),{ok:false,code:'SAVE_ID_REUSED'});
    assert.deepEqual(send(start,'bad-token'),{ok:false,code:'AUTH'});
    assert.deepEqual(send(start,token,'idToken=fixture'),{ok:false,code:'VALIDATION'});
    assert.equal((await db.doc('devMatches/'+id).get()).data().revision,1);
});


test('DEV transport sends token in the simple POST body and suppresses error detail', async () => {
    const {createAppsScriptDevTransport} = await import('../apps-script/transport.mjs');
    const payload = {matchId:'fixture',command:'pause'};
    const url = 'https://script.google.com/macros/s/fixture/exec';
    assert.throws(() => createAppsScriptDevTransport(url+'?token=fixture'));
    const send = createAppsScriptDevTransport(url, async (target, options) => {
        assert.equal(target,url);
        assert.equal(options.headers['Content-Type'],'text/plain;charset=UTF-8');
        assert.equal(options.credentials,'omit');
        assert.deepEqual(JSON.parse(options.body), { idToken:'fixtureToken',input:payload });
        return {ok:true,redirected:true,url:'https://script.googleusercontent.com/fixture',
            headers:new Headers({'content-type':'application/json'}),
            json:async () => ({ok:false,code:'AUTH',message:'fixtureToken'})};
    });
    assert.deepEqual(await send('fixtureToken',payload),{ok:false,code:'AUTH'});
});
