// Local build candidate for a separate DEV script project.
const SUU_DEV_PROJECT = 'suu-fc-development';

function doPost(event) {
  try {
    const body = event?.postData;
    if (event?.queryString || !body || !/^text\/plain(?:;|$)/i.test(body.type || '') ||
        typeof body.contents !== 'string' || body.contents.length > 110000 ||
        Utilities.newBlob(body.contents).getBytes().length > 110000) {
      throw failure('VALIDATION', 'Invalid request.');
    }
    const envelope = JSON.parse(body.contents);
    if (!envelope || Object.keys(envelope).length !== 2 || !envelope.input ||
        typeof envelope.input !== 'object' || Array.isArray(envelope.input)) {
      throw failure('VALIDATION', 'Invalid request.');
    }
    return devJson_(devSubmit_(envelope.idToken, envelope.input));
  } catch (error) {
    const known = ['AUTH', 'FORBIDDEN', 'MATCH_LOCKED', 'NOT_FOUND', 'REVISION', 'VALIDATION',
      'SAVE_ID_REUSED', 'TIMER_STATE', 'TIMER_RESET_PROTECTED', 'TIMER_EVENT_CONFLICT', 'RETRY'];
    const code = error.name === 'SyntaxError' || error.name === 'ValidationError' ? 'VALIDATION' :
      known.includes(error.code) ? error.code : 'INTERNAL';
    return devJson_({ok: false, code});
  }
}

function devJson_(data) {
  return ContentService.createTextOutput(JSON.stringify(data)).setMimeType(ContentService.MimeType.JSON);
}

function devRpc_(url, headers, payload) {
  const response = UrlFetchApp.fetch(url, {
    method: 'post', headers, contentType: 'application/json', payload: JSON.stringify(payload),
    muteHttpExceptions: true, followRedirects: false
  });
  const status = response.getResponseCode();
  if (status < 200 || status >= 300) {
    if (status === 409) throw failure('ABORTED', 'Transaction aborted.');
    if (status === 429 || status >= 500) throw failure('RETRY', 'Try the same save ID again.');
    if (status === 400 || status === 401 || status === 403) throw failure('UPSTREAM_DENIED', 'Request rejected.');
    throw failure('INTERNAL', 'Unexpected API response.');
  }
  return JSON.parse(response.getContentText());
}

function devActor_(idToken) {
  if (typeof idToken !== 'string' || idToken.length > 8192 ||
      !/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(idToken)) {
    throw failure('AUTH', 'A Firebase token is required.');
  }
  const apiKey = PropertiesService.getScriptProperties().getProperty('SUU_DEV_FIREBASE_WEB_API_KEY');
  if (!apiKey) throw failure('INTERNAL', 'DEV configuration is missing.');
  let claims;
  try {
    claims = JSON.parse(Utilities.newBlob(Utilities.base64DecodeWebSafe(idToken.split('.')[1])).getDataAsString());
  } catch (_) { throw failure('AUTH', 'Invalid Firebase token.'); }
  const seconds = Math.floor(Date.now() / 1000);
  if (claims.aud !== SUU_DEV_PROJECT || claims.iss !== 'https://securetoken.google.com/' + SUU_DEV_PROJECT ||
      !Number.isInteger(claims.exp) || claims.exp <= seconds || !Number.isInteger(claims.iat) || claims.iat > seconds ||
      !Number.isInteger(claims.auth_time) || claims.auth_time > seconds) {
    throw failure('AUTH', 'Invalid Firebase token.');
  }
  // Only use claims after Identity Toolkit has accepted this exact token.
  let account;
  try {
    [account] = devRpc_('https://identitytoolkit.googleapis.com/v1/accounts:lookup',
      { 'x-goog-api-key': apiKey }, { idToken }).users ?? [];
  } catch (error) {
    if (error.code === 'UPSTREAM_DENIED') throw failure('AUTH', 'Invalid Firebase token.');
    throw error;
  }
  if (!account || account.localId !== claims.sub || account.disabled || account.emailVerified !== true ||
      !Number.isSafeInteger(Number(account.validSince)) || Number(account.validSince) < 1 ||
      claims.auth_time < Number(account.validSince)) {
    throw failure('AUTH', 'Invalid Firebase account.');
  }
  return { ...claims, uid: account.localId };
}

function devDigest_(value) {
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, value, Utilities.Charset.UTF_8)
    .map(byte => ((byte + 256) % 256).toString(16).padStart(2, '0')).join('');
}

function devValue_(value) {
  if (value === null) return {nullValue:null};
  if (typeof value === 'boolean') return {booleanValue:value};
  if (typeof value === 'string') return {stringValue:value};
  if (Number.isSafeInteger(value)) return {integerValue:String(value)};
  if (typeof value === 'number' && Number.isFinite(value)) return {doubleValue:value};
  if (Array.isArray(value)) return {arrayValue:{values:value.map(devValue_)}};
  if (value && typeof value === 'object') {
    return {mapValue:{fields:Object.fromEntries(Object.entries(value).map(([key, item]) => [key, devValue_(item)]))}};
  }
  throw failure('INTERNAL', 'Invalid persisted value.');
}

function devReadValue_(value) {
  if ('mapValue' in value) return Object.fromEntries(Object.entries(value.mapValue.fields ?? {})
    .map(([key, item]) => [key, devReadValue_(item)]));
  if ('arrayValue' in value) return (value.arrayValue.values ?? []).map(devReadValue_);
  if ('integerValue' in value && Number.isSafeInteger(Number(value.integerValue))) return Number(value.integerValue);
  for (const key of ['nullValue', 'booleanValue', 'stringValue', 'doubleValue']) {
    if (key in value) return value[key];
  }
  throw failure('INTERNAL', 'Unsupported persisted value.');
}

function devSubmit_(idToken, input) {
  const actor = devActor_(idToken);
  const prepared = prepareMatch(actor, input, SUU_DEV_PROJECT, devDigest_);
  const database = 'projects/' + SUU_DEV_PROJECT + '/databases/(default)';
  const name = path => database + '/documents/' + path;
  const headers = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  const rpc = (method, data) => devRpc_('https://firestore.googleapis.com/v1/' + database +
    '/documents:' + method, headers, data);

  for (let attempt = 0; attempt < 3; attempt++) {
    const {transaction} = rpc('beginTransaction', { options:{ readWrite:{} } });
    try {
      const rows = rpc('batchGet', {documents:prepared.paths.map(name), transaction});
      const found = new Map(rows.filter(row => row.found).map(row =>
        [row.found.name, devReadValue_({mapValue:{fields:row.found.fields ?? {}}})]));
      const writes = [];
      const write = (path, data, create) => writes.push({
        update: {name:name(path), fields:devValue_(data).mapValue.fields},
        ...(create ? {currentDocument:{exists:false}} : {})
      });
      const result = planMatch({ actor, input, prepared, documents:prepared.paths.map(path => found.get(name(path))),
        tx:{create:(path,data) => write(path,data,true),set:write},
        at:Date.now(), domainFor:legacyDomain_, digest:devDigest_ });
      if (writes.length) rpc('commit', {writes,transaction});
      else rpc('rollback', {transaction});
      return result;
    } catch (error) {
      try { rpc('rollback', {transaction}); } catch (_) {}
      if (error.code !== 'ABORTED') throw error;
      if (attempt === 2) throw failure('RETRY', 'Try the same save ID again.');
      Utilities.sleep(25 * (attempt + 1));
    }
  }
}
