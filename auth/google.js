const endpoint = 'https://script.google.com/macros/s/AKfycbzoKZHhwPrYVYnFGBwbrAEo0Ih-XJnxKGicoj8nkDwQp2mngsNe1AtkIjtXsYCAWfcv/exec';
const callback = '/auth/callback.html';
const stateKey = 'fc_suu_google_pending_v1';
const sessionKey = 'fc_suu_sheets_session_v1';
const status = document.getElementById('googleLoginStatus');
const login = document.getElementById('googleLoginButton');

function base64url(bytes) {
    return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
}

async function call(action,payload) {
    const response = await fetch(endpoint,{
        method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},credentials:'omit',
        body:JSON.stringify({action,...payload}),referrerPolicy:'no-referrer',
        signal:AbortSignal.timeout(25000)
    });
    if (!response.ok) throw Error('Apps Script холболт амжилтгүй.');
    const result = await response.json();
    if (!result.ok) throw Error(result.error || 'Google нэвтрэлт амжилтгүй.');
    return result;
}

if (login) {
    call('googleLoginStatus',{}).then(({enabled})=>{
        if (enabled === true) {
            login.hidden = false;
            login.disabled = false;
            login.style.removeProperty('display');
        }
    }).catch(()=>{});
}

if (login) login.addEventListener('click',async ()=>{
    login.disabled = true;
    status.textContent = 'Google нэвтрэлтийг эхлүүлж байна…';
    try {
        const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)));
        const digest = await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier));
        const result = await call('googleLoginStart',{challenge:base64url(new Uint8Array(digest))});
        const url = new URL(result.url);
        const state = url.searchParams.get('state');
        if (url.origin !== 'https://accounts.google.com' || url.pathname !== '/o/oauth2/v2/auth' ||
            url.searchParams.get('redirect_uri') !== location.origin+callback || !/^[a-f0-9]{64}$/.test(state || '')) {
            throw Error('OAuth хаяг буруу байна.');
        }
        sessionStorage.setItem(stateKey,JSON.stringify({state,verifier}));
        location.assign(url);
    } catch (error) {
        status.textContent = error.message;
        login.disabled = false;
    }
});

if (location.pathname===callback) {
    const params = new URLSearchParams(location.search);
    history.replaceState(null,'',callback);
    try {
        const pending = JSON.parse(sessionStorage.getItem(stateKey) || 'null');
        sessionStorage.removeItem(stateKey);
        const code = params.get('code'), state = params.get('state');
        if (!code || pending?.state !== state) throw Error('Google баталгаажуулалт тасарсан. Дахин нэвтэрнэ үү.');
        const {token,auditGap} = await call('googleLoginFinish',{code,state,verifier:pending.verifier});
        if (!/^[a-f0-9]{64}$/.test(token || '')) throw Error('сесс үүсээгүй.');
        sessionStorage.setItem(sessionKey,JSON.stringify({token,auditGap:auditGap===true}));
        location.replace('../admin/');
    } catch (error) {
        status.textContent = error.message;
    }
}
