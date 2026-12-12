import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createMatchServer, projectId } from './match-server.mjs';

if (process.env.FIRESTORE_EMULATOR_HOST !== '127.0.0.1:8180' ||
    process.env.FIREBASE_AUTH_EMULATOR_HOST !== '127.0.0.1:9199') {
    throw new Error('Local Auth and Firestore emulators required.');
}
const require = createRequire((process.env.FIREBASE_TEST_DEPS ?? new URL('.', import.meta.url).pathname) + '/package.json');
const { initializeApp } = require('firebase-admin/app');
const { getFirestore } = require('firebase-admin/firestore');
const { getAuth } = require('firebase-admin/auth');
const app = initializeApp({ projectId });
const submit = createMatchServer({
    db: getFirestore(app),
    verifyIdToken: token => getAuth(app).verifyIdToken(token, true),
    legacySource: await readFile(process.env.SUU_LEGACY_SOURCE, 'utf8')
});
const origins = new Set(['http://127.0.0.1:3000', 'http://localhost:3000']);

createServer(async (req, res) => {
    if (origins.has(req.headers.origin)) {
        res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
        res.setHeader('Vary', 'Origin');
        res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
        res.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    } else if (req.headers.origin) {
        res.writeHead(403).end();
        return;
    }
    if (req.method === 'OPTIONS') { res.writeHead(204).end(); return; }
    if (req.method !== 'POST' || req.url !== '/match') { res.writeHead(404).end(); return; }
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 'no-store');
    const token = /^Bearer (\S+)$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) { res.writeHead(401).end(JSON.stringify({ ok: false, code: 'AUTH' })); return; }
    try {
        let size = 0;
        const chunks = [];
        for await (const chunk of req) {
            size += chunk.length;
            if (size > 110000) throw Object.assign(new Error('Request too large.'), { code: 'VALIDATION' });
            chunks.push(chunk);
        }
        const payload = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
            throw Object.assign(new Error('Invalid command.'), { code: 'VALIDATION' });
        }
        const result = await submit(token, payload);
        res.writeHead(result.ok ? 200 : 409).end(JSON.stringify(result));
    } catch (error) {
        const code = String(error.code ?? '');
        const authorization = code === 'AUTH' || code.startsWith('auth/');
        const forbidden = ['FORBIDDEN', 'MATCH_LOCKED'].includes(code);
        const validation = error instanceof SyntaxError || error.name === 'ValidationError' ||
            ['VALIDATION', 'REVISION', 'SAVE_ID_REUSED', 'TIMER_STATE', 'TIMER_RESET_PROTECTED', 'TIMER_EVENT_CONFLICT'].includes(code);
        const status = authorization ? 401 : forbidden ? 403 : code === 'NOT_FOUND' ? 404 : validation ? 400 : 500;
        const message = status >= 500 || authorization ? undefined : error.message;
        res.writeHead(status).end(JSON.stringify({ ok: false, code: status >= 500 ? 'INTERNAL' : authorization ? 'AUTH' : code || 'VALIDATION', message }));
    }
}).listen(8181, '127.0.0.1');
