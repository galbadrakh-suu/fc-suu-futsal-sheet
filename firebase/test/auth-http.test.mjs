import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { projectId } from '../match-server.mjs';

const require = createRequire((process.env.FIREBASE_TEST_DEPS ?? new URL('.', import.meta.url).pathname) + '/package.json');
const {initializeApp}=require('firebase-admin/app');
const {getAuth}=require('firebase-admin/auth');
const {getFirestore}=require('firebase-admin/firestore');
const {deleteApp}=require('firebase-admin/app');
const endpoint='http://127.0.0.1:9199/identitytoolkit.googleapis.com/v1/accounts:';
async function provider(action,body) {
    const r=await fetch(endpoint+action+'?key=fixture',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
    const data=await r.json(); assert.ok(r.ok,JSON.stringify(data)); return data;
}
async function request(token, input) {
    const r=await fetch('http://127.0.0.1:8181/match',{method:'POST',
        headers:{'Content-Type':'application/json',Authorization:'Bearer '+token,Origin:'http://127.0.0.1:3000'},
        body:JSON.stringify(input)});
    return [r.status,await r.json()];
}
test('local HTTP match endpoint accepts Email/Password and synthetic Google Auth emulator tokens', async t => {
    assert.equal(process.env.FIRESTORE_EMULATOR_HOST,'127.0.0.1:8180');
    assert.equal(process.env.FIREBASE_AUTH_EMULATOR_HOST,'127.0.0.1:9199');
    const app=initializeApp({projectId});
    t.after(() => deleteApp(app));
    const auth=getAuth(app);
    const db=getFirestore(app);
    const id='auth_http_fixture';
    const uid='email_http_'+Date.now();
    const email=uid+'@example.test', password='synthetic-local-fixture';
    await auth.createUser({uid,email,password,emailVerified:true});
    const signIn=await provider('signInWithPassword',{email,password,returnSecureToken:true});
    const command={matchId:id,saveId:'start_http',baseRevision:0,clockVersion:0,command:'start',halfMinutes:8};
    await db.doc('devMatches/'+id).set({revision:0,match:{id,homeScore:0,awayScore:0,status:'upcoming',goals:[],cards:[]}});
    assert.equal((await request(signIn.idToken,command))[0],403);
    await db.doc('adminRoles/'+uid).set({role:'scoreadmin'});
    assert.equal((await request(signIn.idToken,command))[0],200);
    assert.equal((await request('invalid',command))[0],401);
    const google=await provider('signInWithIdp',{
        postBody:new URLSearchParams({providerId:'google.com',id_token:JSON.stringify({
            sub:'synthetic-google-'+Date.now(),email:'google_'+Date.now()+'@example.test',email_verified:true
        })}).toString(),requestUri:'http://localhost',returnSecureToken:true
    });
    await db.doc('adminRoles/'+google.localId).set({role:'superadmin'});
    const result=await request(google.idToken,{...command,baseRevision:1,clockVersion:1,command:'pause',saveId:'pause_http'});
    assert.equal(result[0],200,JSON.stringify(result));
});
