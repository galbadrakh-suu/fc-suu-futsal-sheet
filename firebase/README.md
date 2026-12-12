# DEV-008-B Firebase foundation

GitHub Pages continues to load the Apps Script V3.1 backend. The optional adapter runs only on localhost, with Firestore and Auth emulators and a demo project namespace. The SDK target is modular CDN 13.5.0. Development project ID is `suu-fc-development`, production project ID is `suu-fc-production`. Use separate web app configurations and UID role assignments. Production activation requires a later change.

| Path | Prototype access |
| --- | --- |
| `league/public` | Public get for a sanitized teams, players, rounds and revision snapshot. Client writes denied. |
| `matches/{id}` | Public read of synthetic match clock and result records. Editor updates must match one transaction receipt. Client create/delete denied. |
| `matches/{id}/writers/{uid}/saves/{saveId}` | Own receipt get for the submitting editor, audit access for Super Admin. Immutable receipts store the bounded proposal, revision and outcome. Conflict receipts retain stale proposals without changing the match. |
| `adminRoles/{uid}` | Own document get. Client writes denied for every role. Provision or revoke roles through a trusted operator in each project. |
| `newsDrafts/{id}` | Super Admin only. Reserved for access tests. The existing news system continues via Apps Script. |
| `archives/{id}` | Super Admin read of trusted imports. Client writes denied. |

The prototype uses a per-match revision, immutable save IDs, paired transaction writes and server time. It supports start, pause, resume and corrections of synthetic finished score totals. The Score Admin cutoff refers to the original `finishedAt` and uses `request.time`. Public clients derive elapsed time from timestamps. Per-match documents keep timer writes from invalidating the league directory and allow future listeners to subscribe only to active matches.

Put real match mutations behind the existing Apps Script path until the Firebase design can enforce roster and event relationships, recalculation of goal totals, full three-way merge and recoverable conflict snapshots. The same applies to halftime, second half, finish, reopen, restart, reset, match setup and edit locks. News, images, static share pages, AI News export, media and traffic keep their existing API paths. Never seed real match data into this prototype.

For a later login cutover, provision separate Firebase accounts with verified email and operator-assigned UID roles. Use the username only as a display label or a privately managed roster reference. Use provider invitation/password reset to activate accounts and require a verified email before granting a role. Keep legacy username/password login for Apps Script until cutover. Do not copy credentials, password hashes or sessions between systems. Google provider setup is separate from this email/password prototype.

Run from a machine with Firebase CLI and Java. Install `firebase@13.5.0` and `@firebase/rules-unit-testing` as test-only dependencies and set `FIREBASE_TEST_DEPS` to their package directory. From this directory run:

```sh
firebase emulators:exec --project demo-suu-fc-development --only firestore,auth 'node --test test/rules.test.mjs'
```

The suite uses synthetic records and two local demo namespaces. Firebase config here is for local emulators. Production Rules are a separate review and release.

## DEV-008-C trusted commands

The full local flow is separate from the B prototype. Initialize the local Auth and Firestore emulators and run `local-server.mjs` with `FIREBASE_TEST_DEPS`, `FIRESTORE_EMULATOR_HOST=127.0.0.1:8180`, `FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9199`, and `SUU_LEGACY_SOURCE` pointing to the private audited Code V3.1 file. The localhost adapter exposes `submitTrustedMatch` for clients hosted at `http://127.0.0.1:3000`. Seed synthetic roster data in `league/public` and synthetic records in `devMatches/{id}` through the local emulator administration path. The original B adapter and match namespace remain available for their tests.

The server checks the current UID role inside each transaction. Browser clients can read the public DEV match documents. Trusted code owns revisions, saves, version snapshots, and conflict archives. Concurrent changes to independent fields merge. Goal and card lists retain the legacy atomic-array behavior. Requests use the original V3.1 timer and event validation without running its Sheets or Apps Script integrations.

Run the Firestore suites serially because both reset their demo fixtures. Then run the browser test with `SUU_TEST_TAILWIND` pointing to the local Tailwind fixture.

```sh
node --test --test-concurrency=1 test/rules.test.mjs test/match-server.test.mjs
node --test test/news-images.test.mjs
node --test test/auth-http.test.mjs  # with local-server.mjs and both emulators running
```

The browser uses static JPEGs only for verified published cover revisions. It keeps lazy loading, shares in-flight work, caches by revision, and uses the original image API for missing covers, drafts and gallery images. Future responsive variants require actual published files before advertising them through srcset.

### Spark hosting options

- A separate Apps Script DEV web app can use the deploying user's short-lived OAuth token with datastore scope and DEV IAM permissions. Verify the incoming Firebase ID token independently. This keeps key files out of the system and adds an Apps Script hop, operator account lifecycle and Apps Script quotas.
- Cloudflare Workers Free provides 100,000 requests per day and 10 ms CPU per request. Google IAM access would need a trusted external workload identity and federation, plus transaction calls to Seoul. Benchmark CPU and latency after establishing a keyless token source.
- GitHub Actions provides OIDC federation for scheduled or manual jobs such as validation and export. A workflow is unsuitable for serving interactive match commands. A separately managed host can serve commands if it has a renewable identity and IAM federation. Its operational cost depends on the host already available.

## DEV-008-E1 local checkpoint

The old `matches/{id}` prototype is read-only from browser clients, including Score Admin and Super Admin. Its old client command was retired. `devMatches/{id}` is also read-only for browsers. The Node server and Apps Script DEV candidate share the same command planner. Version, receipt and archive writes are performed by the trusted transaction. Public clients can read the directory once and watch a selected match. Stop the subscription on navigation, when the tab is hidden, or when the match ends. Explicitly reopen the view to follow a reopened match.

Build the private Google Apps Script bundle outside Git. It embeds the audited V3.1 source privately and exposes only the DEV command handler over HTTP.

```sh
node firebase/apps-script/build.mjs /path/to/private/Code_V3.1.gs /tmp/suu-dev-match.gs
SUU_DEV_SCRIPT_BUNDLE=/tmp/suu-dev-match.gs node --test firebase/test/apps-script-rest.test.mjs
```

The browser candidate sends a simple `text/plain` POST. Put the Firebase ID token in the JSON body. The adapter sends the DEV Firebase web API key in an API header, and the operator OAuth access token in the Bearer header to Firestore only. The adapter checks the exact token through Identity Toolkit, pins DEV claims, checks the account status and revocation time, and reads the UID role inside the transaction. Responses expose fixed error codes. The HTTP response is not proof of a write, so clients retry ambiguous results only with the original save ID and body.

### Remote DEV setup after approval

1. In Firebase Console, select `suu-fc-development` and verify Spark, Firestore default database and location. Register the DEV web app, enable Email/Password and Google, and add only the intended DEV origin to the authorized domains. Keep PROD on its own project.
2. In Google Cloud Console for DEV, verify Firestore and Identity Toolkit APIs, and configure OAuth consent for the separate DEV script. Give a dedicated operator the minimum DEV IAM permissions for entity get, create and update and transaction begin/rollback. Review the custom role against Firestore IAM before granting. Keep role provisioning with a separate operator. Use the web app's Firebase API key restricted to Identity Toolkit in private Script Properties, and do not create a service account key.
3. In a separate Apps Script project, link the DEV standard Cloud project and use the private bundle and the included manifest. Configure `SUU_DEV_FIREBASE_WEB_API_KEY` in Script Properties. Deploy as the designated operator only after authorization. Never use the existing V3.1 production web app URL.
4. Verify on the exact approved DEV origin in a real browser. The browser must be able to read the JSON after Google's ContentService redirect. Check that Google's initial POST redirect is 302/303 and the redirected request is a GET without the token or body. Treat failed CORS, a 307/308 redirect, or a non-Google redirect as a release blocker. Cross-origin reachability is independent of request authentication.
5. Separately approve the locked Rules, synthetic seed and UID role assignments. Test actual Email/Password and Google login, wrong-project/revoked credentials, permission boundaries, save retries and latency. The emulator test uses a simulated Identity Toolkit response and live local Firestore REST. Production and the existing news backup pipeline are outside this change.
