// Use only an operator-confirmed, separate DEV deployment URL.
export function createAppsScriptDevTransport(endpoint, request = fetch) {
    const url = new URL(endpoint);
    if (url.origin !== 'https://script.google.com' || url.username || url.password ||
        !/^\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(url.pathname) || url.search || url.hash) {
        throw new Error('A confirmed Apps Script DEV execution URL is required.');
    }
    return async (idToken, input) => {
        try {
            const response = await request(url.href, {
                method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
                credentials: 'omit', referrerPolicy: 'no-referrer', redirect: 'follow',
                body: JSON.stringify({ idToken, input }), signal: AbortSignal.timeout(15000)
            });
            if (!response.ok || !/^application\/json\b/i.test(response.headers.get('content-type') ?? '') ||
                (response.redirected && new URL(response.url).origin !== 'https://script.googleusercontent.com')) {
                return { ok: false, code: 'TRANSPORT' };
            }
            const result = await response.json();
            if (result?.ok === true && Number.isSafeInteger(result.revision) && result.match?.id === input.matchId) {
                return { ok: true, revision: result.revision, match: result.match };
            }
            const allowed = ['AUTH','FORBIDDEN','MATCH_LOCKED','NOT_FOUND','REVISION','VALIDATION','CONFLICT',
                'SAVE_ID_REUSED','TIMER_STATE','TIMER_RESET_PROTECTED','TIMER_EVENT_CONFLICT','RETRY','INTERNAL'];
            return allowed.includes(result?.code) ? { ok: false, code: result.code } : { ok: false, code: 'TRANSPORT' };
        } catch (_) {
            return { ok: false, code: 'TRANSPORT' };
        }
    };
}
