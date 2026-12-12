export const defaultBackend = 'apps-script';
export const firebaseProjects = Object.freeze({
    development: 'suu-fc-development',
    production: 'suu-fc-production'
});
export const firebaseSdkVersion = '13.5.0';

export async function openFirebaseDevelopment(config, { hostname = globalThis.location?.hostname, load = url => import(url) } = {}) {
    if (hostname !== 'localhost' && hostname !== '127.0.0.1') {
        throw new Error('Firebase foundation is local only.');
    }
    if (config?.projectId !== firebaseProjects.development || !config.apiKey || !config.appId) {
        throw new Error('Firebase development web configuration required.');
    }

    const base = 'https://www.gstatic.com/firebasejs/' + firebaseSdkVersion;
    const [appSdk, authSdk, storeSdk] = await Promise.all(
        ['app', 'auth', 'firestore'].map(module => load(base + '/firebase-' + module + '.js'))
    );
    const emulatorProject = 'demo-' + firebaseProjects.development;
    const app = appSdk.initializeApp({ ...config, projectId: emulatorProject }, emulatorProject);
    const auth = authSdk.getAuth(app);
    const db = storeSdk.getFirestore(app);
    authSdk.connectAuthEmulator(auth, 'http://127.0.0.1:9199');
    storeSdk.connectFirestoreEmulator(db, '127.0.0.1', 8180);
    return {
        signIn: (email, password) => authSdk.signInWithEmailAndPassword(auth, email.trim(), password),
        signInWithGoogle: () => authSdk.signInWithPopup(auth, new authSdk.GoogleAuthProvider()),
        async submitTrustedMatch(command) {
            const user = auth.currentUser;
            if (!user) throw new Error('Sign in before saving a match.');
            const response = await fetch('http://127.0.0.1:8181/match', {
                method: 'POST',
                headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' },
                body: JSON.stringify(command)
            });
            return response.json();
        },
        signOut: () => authSdk.signOut(auth),
        async readRole(uid) {
            const role = await storeSdk.getDoc(storeSdk.doc(db, 'adminRoles', uid));
            return role.data()?.role ?? null;
        },
        async readPublicMatch(matchId) {
            return (await storeSdk.getDoc(publicMatchReference(storeSdk, db, matchId))).data() ?? null;
        },
        watchActiveMatch(matchId, receive, onError) {
            return watchActiveMatch(storeSdk, db, matchId, receive, onError, globalThis.document);
        },
        async readLeagueDirectory() {
            const state = await storeSdk.getDoc(storeSdk.doc(db, 'league', 'public'));
            return state.exists() ? { ok: true, data: state.data() } : { ok: false, code: 'SETUP' };
        }
    };
}

export function elapsedMilliseconds(clock, now) {
    const end = Math.floor(clock.pausedAt?.toMillis() ?? now);
    const active = clock.runningSince ? Math.max(0, end - Math.floor(clock.runningSince.toMillis())) : 0;
    return Math.min(clock.halfSeconds * 1000, clock.elapsedMs + active);
}

function publicMatchReference(sdk, db, matchId) {
    if (typeof matchId !== 'string' || !/^[A-Za-z0-9_-]{1,100}$/.test(matchId)) throw new Error('Invalid match ID.');
    return sdk.doc(db, 'devMatches', matchId);
}

export function watchActiveMatch(sdk, db, matchId, receive, onError, visibility = globalThis.document) {
    const ref = publicMatchReference(sdk, db, matchId);
    let unsubscribe;
    let disposed = false;
    let generation = 0;

    function detach() {
        generation++;
        unsubscribe?.();
        unsubscribe = undefined;
    }

    function stop() {
        disposed = true;
        detach();
        visibility?.removeEventListener('visibilitychange', sync);
    }

    function sync() {
        if (disposed || visibility?.hidden) {
            detach();
        } else if (!unsubscribe) {
            const current = ++generation;
            unsubscribe = sdk.onSnapshot(ref, { includeMetadataChanges: true }, snapshot => {
                if (current !== generation) return;
                const data = snapshot.data() ?? null;
                const terminal = !data || ['finished', 'postponed'].includes(data.match?.status);
                if (terminal && !snapshot.metadata.fromCache) stop();
                receive(data);
            }, error => {
                if (current !== generation) return;
                stop();
                onError?.(error);
            });
        }
    }

    visibility?.addEventListener('visibilitychange', sync);
    sync();
    return stop;
}
