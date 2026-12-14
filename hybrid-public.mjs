const project = {
    development: {id: 'suu-fc-development', appId: /^1:181331978558:web:[a-f0-9]+$/i},
    production: {id: 'suu-fc-production', appId: /^1:278416181404:web:[a-f0-9]+$/i}
};
const dailyReadBudget = 35000;
const snapshotId = /^[a-f0-9]{64}$/;
const startTimeoutMs = 4500;
const activeMaxAgeMs = 180000;
const idleMaxAgeMs = 420000;

export function selectPublicConfig(environments, hostname) {
    const environment = hostname === 'football.suu.mn' ? 'production' :
        ['localhost', '127.0.0.1'].includes(hostname) ? 'development' : null;
    if (!environment) return null;
    const config = environments?.[environment];
    const target = project[environment];
    const firebase = config?.firebase;
    if (config?.enabled !== true || firebase?.projectId !== target.id ||
        !target.appId.test(firebase.appId ?? '') || !/^[\w-]{30,60}$/.test(firebase.apiKey ?? '')) return null;

    const usage = config.usage ?? {};
    const counts = ['sessions', 'liveUpdates', 'leagueUpdates', 'reconnects', 'heartbeats', 'otherReads'];
    if (counts.some(key => !Number.isSafeInteger(usage[key]) || usage[key] < 0) || usage.sessions < 1) return null;
    const reads = usage.sessions * (2 + usage.liveUpdates + usage.leagueUpdates + 2 * usage.reconnects +
        usage.heartbeats) + 1440 + usage.otherReads;
    if (reads > dailyReadBudget) return null;
    return {projectId: firebase.projectId, appId: firebase.appId, apiKey: firebase.apiKey};
}

export async function readProductionLeague(config, {fetcher = fetch, now = Date.now} = {}) {
    if (config?.enabled !== true || !Number.isSafeInteger(config.estimatedPageLoads) ||
        config.estimatedPageLoads < 1 || !Number.isSafeInteger(config.otherDailyReads) ||
        config.otherDailyReads < 0 || config.estimatedPageLoads + config.otherDailyReads > dailyReadBudget) return null;

    const response = await fetcher('https://firestore.googleapis.com/v1/projects/suu-fc-production/databases/(default)/documents/public/league',
        {signal: AbortSignal.timeout(1500), credentials: 'omit', redirect: 'error'});
    if (!response.ok) return null;
    const {fields} = await response.json();
    const revision = Number(fields?.revision?.integerValue);
    const publishedAt = Number(fields?.publishedAt?.integerValue);
    const age = now() - publishedAt;
    if (!Number.isSafeInteger(revision) || revision < 1 || !Number.isSafeInteger(publishedAt) ||
        age < -30000 || age >= idleMaxAgeMs) return null;
    const data = JSON.parse(fields.payload.stringValue);
    const {teams, players, rounds, prizes, settings} = data;
    if (![teams, players, rounds].every(Array.isArray)) return null;
    return {revision, league: {teams, players, rounds, prizes, settings}};
}

export function startPublicFeed({connect, apply, fallback, revision, now = Date.now,
    setTimer = setTimeout, clearTimer = clearTimeout}) {
    let stopped = false, ready = false, unsubscribe, timer, sequence = 0;
    let league, loadingLeague, applied = 0, latestSeen = 0, latestPublished = 0;
    let resolve;
    const initialized = new Promise(done => { resolve = done; });

    function close() {
        stopped = true;
        clearTimer(timer);
        unsubscribe?.();
        resolve(false);
    }

    function fail() {
        if (stopped) return;
        const wasReady = ready;
        close();
        if (wasReady) fallback();
    }

    async function receive(source, snapshot) {
        if (stopped) return;
        const {revision: current, publishedAt, leagueVersion, payload, updatedAt} = snapshot ?? {};
        if (!Number.isSafeInteger(current) || current < 1 || !Number.isSafeInteger(publishedAt) ||
            publishedAt > now() + 30000 || !snapshotId.test(leagueVersion ?? '')) throw Error('HYBRID_SNAPSHOT');
        if (current < latestSeen || (current === latestSeen && publishedAt <= latestPublished)) return;
        if (current < revision()) throw Error('HYBRID_OLDER_THAN_SHEETS');

        const active = JSON.parse(payload);
        if (!Array.isArray(active) || active.some(match => match?.status !== 'live' || typeof match.id !== 'string')) {
            throw Error('HYBRID_MATCHES');
        }
        const maxAge = active.length ? activeMaxAgeMs : idleMaxAgeMs;
        if (now() - publishedAt >= maxAge) throw Error('HYBRID_STALE');
        latestSeen = current;
        latestPublished = publishedAt;
        const attempt = ++sequence;
        if (league?.version !== leagueVersion) {
            if (loadingLeague && loadingLeague.version !== leagueVersion) throw Error('HYBRID_VERSION_RACE');
            if (!loadingLeague) {
                loadingLeague = {version: leagueVersion, value: source.league()};
                if (ready) {
                    clearTimer(timer);
                    timer = setTimer(fail, startTimeoutMs);
                }
            }
            const result = await loadingLeague.value;
            if (stopped || attempt !== sequence) return;
            loadingLeague = null;
            if (result?.leagueVersion !== leagueVersion) throw Error('HYBRID_VERSION');
            league = {version: leagueVersion, data: JSON.parse(result.payload)};
        }
        const data = league.data;
        if (![data?.teams, data?.players, data?.rounds, data?.matches].every(Array.isArray)) throw Error('HYBRID_LEAGUE');
        if (current < revision()) throw Error('HYBRID_OLDER_THAN_SHEETS');
        if (current !== applied) {
            const live = new Map(active.map(match => [match.id, match]));
            if (live.size !== active.length || active.some(match => !data.matches.some(row => row.id === match.id))) {
                throw Error('HYBRID_MATCH_ID');
            }
            apply({...data, revision: current, updatedAt, matches: data.matches.map(match => live.get(match.id) ?? match)});
            applied = current;
        }
        clearTimer(timer);
        timer = setTimer(fail, Math.max(0, publishedAt + maxAge - now()));
        ready = true;
        resolve(true);
    }

    timer = setTimer(fail, startTimeoutMs);
    Promise.resolve().then(connect).then(source => {
        if (stopped) return;
        const stop = source.watch(snapshot => { void receive(source, snapshot).catch(fail); }, fail);
        if (stopped) stop();
        else unsubscribe = stop;
    }).catch(fail);
    return {initialized, close, get active() { return ready && !stopped; }};
}

export async function openFirebasePublic(config) {
    const root = 'https://www.gstatic.com/firebasejs/13.5.0/';
    const [{initializeApp}, sku] = await Promise.all([
        import(root + 'firebase-app.js'), import(root + 'firebase-firestore.js')
    ]);
    const db = sku.getFirestore(initializeApp(config, 'suu-fc-hybrid-public'));
    return {
        league: async () => (await sku.getDocFromServer(sku.doc(db, 'public', 'league'))).data(),
        watch(next, fail) {
            let seenServer = false;
            return sku.onSnapshot(sku.doc(db, 'public', 'live'), {includeMetadataChanges: true}, change => {
                if (change.metadata.fromCache) {
                    if (seenServer) fail(Error('HYBRID_OFFLINE'));
                    return;
                }
                seenServer = true;
                if (change.exists()) next(change.data());
                else fail(Error('HYBRID_NOT_FOUND'));
            }, fail);
        }
    };
}
