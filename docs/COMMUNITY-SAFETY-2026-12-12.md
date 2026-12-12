# Community safety — phase 2, 12 December 2026

Extends the existing community implementation from the website workspace and isolated staging service. No second chat store or UI was built. The [audit PR](https://github.com/medbiomate/trikonet_backend/pull/1) established that production still uses the legacy service; this change has not been deployed.

## Behavior added or corrected

- Blocked language goes through the database-backed mask/strike pipeline instead of being rejected before processing. Original and cleaned bodies are retained separately, and public projections omit originals. Configured clinical allowlist terms and innocent whole-word substrings remain unchanged.
- Persist the message and its pending AI review in one PostgreSQL transaction. A missing/unavailable provider leaves durable review work rather than losing it after a successful send. Classification remains asynchronous; confirmed abuse hides the message, creates a strike and goes to administrator review rather than immediately banning the account. Legacy reported messages use their existing text field for classification.
- The Redis send path enforces at least ten seconds in launch mode even if stored configuration contains a smaller value. The existing atomic 100/user/community/IST-day cap remains active for staff as well; staff bypass the interval only. Quotas remain OFF by default.
- Feed GET no longer creates membership, so merely reading a community cannot grant shared-community photo access. Explicit `POST /communities/:id/join` requires `consent:true`. `GET /communities/membership` reads the signed-in user's memberships for cross-device restoration. Sending remains an explicit participation action and preserves the existing join-on-send compatibility behavior for installed clients.
- Flutter now calls the explicit Join API, syncs previously stored explicit consent and restores server memberships on another device. Offline/legacy reads retain device consent. A Join falls back to the legacy feed only on 404/405, never on ambiguous failures. Enhanced chat delegates blocked terms to the backend; legacy chat retains its local rejection until the enhanced response is present. No widget sizes, colours, fonts, labels or icons changed.

## Existing code preserved and Git baseline

The GitHub backend baseline did not contain the deployed community files or the existing local enhanced community directory. This PR brings those existing modules, word-list attribution, migration and unit tests under version control as prerequisites. It does not replace the GitHub server with a different local server or activate the V2 switch there. The shared service already includes quota/trust/licence/job hooks from earlier local/staging work; those are preserved rather than rebuilt or deployed as additional phases.

The actual proposed staging delta is only three pre-existing files: `community-chat/service.mjs`, `repository.mjs` and `limits.mjs`. `community-safety-staging.patch` shows that delta against the audited staging bytes. `community-safety-staging-base.json` records their expected SHA-256 hashes. The full reused migration is included for local reproducibility; it must **not** be rerun as part of this three-file staging rollout. It includes earlier feature tables and historical-job handling outside this phase.

The Flutter app has no Git repository. Its exact three-file companion change, including regressions, is in `community-safety-flutter.patch`; `community-safety-flutter-base.json` records the original hashes. It is already applied locally. Both backend and Flutter patches were applied to fresh copies of their expected originals and the full resulting bytes matched the proposed files. The local backend's three source files were also updated from a verified recovery copy; all other existing local work is preserved.

## Validation

Run `node scripts/test-community-safety-local.mjs`. It creates disposable local PostgreSQL and Redis processes bound to 127.0.0.1, initializes the migration, uses synthetic identities, and deletes its databases/files/processes on completion. It requires PostgreSQL tools (`PG_BIN_DIR`, default Homebrew PostgreSQL 16) and `redis-server`/`redis-cli`. It never connects to a remote DB or API. The test itself independently refuses a non-loopback URL or a database other than `medbiomate_community_safety_test`.

Fresh results:

- Real local PostgreSQL/Redis: 16 subchecks plus parent, 17 reported passes, no failures/skips. Covers atomic launch slow mode/cap and staff behavior; editable blocked/allow/scam lists; exact §15 contact/clinical strings; original/clean storage; new-account links/photos and recruiter exemption; explicit consent and shared-photo boundary; privacy after cached reads; reported photos; ordinary/weighted reports; daily strike penalties and weekly mute; ban check ordering; nonblocking/durable AI work, provider failure, selective candidates and confirmed-abuse hiding; injected DB failure proving message/review rollback together; AI retries continuing through job-feed outages.
- Backend regression units: 11 passed (policy/filter, admin authentication/CSRF and signatures, signed-avatar privacy/revocation, legacy community behavior).
- Flutter `test/communities_test.dart`: 18 passed, including cross-device membership restoration and server delegation of blocked terms. Prior Join tests now distinguish a membership metadata read from a conversation read or join mutation.
- Targeted Flutter analysis: no errors/warnings; 37 informational style/material import notices remain.
- Proposed backend modules pass Node syntax checks. Both release patches pass exact application and full byte readback verification.

Logs are local in the website workspace `tmp/community-safety-20261212/`: `community-safety-local.log`, `community-safety-unit.log`, `community-safety-flutter.log`, `community-safety-analyze.log`. The former staging-only HTTP/AdMob integration suite is not claimed as a fresh pass. The audit's unrelated job-like failure remains for its own phase.

## Review and staging rollout

The handoff requires: “make one phase per PR, and get owner review before each deploy.” Therefore this PR prepares the concrete source/payload without restarting or writing to staging/canary/production. `node scripts/prepare-community-safety-release.mjs <output-directory>` creates the exact three-file payload with original/proposed hashes; it does not deploy. A prepared payload is already stored locally under `tmp/community-safety-20261212/release/`.

After owner review, check the target is `mb-community-staging-node`, with mount `/srv/medbiomate-rebuild/staging/community-chat-20261210/backend`; compare all three current hashes to the base manifest, stop on any drift, capture complete recovery copies, upload/read back the three proposed files and check their syntax. Restart only that isolated staging container. Rebuild the staged Flutter bundle with the companion patch and check Join, privacy and masked synthetic messages. No real messages/joins or FCM delivery should be used for those checks. Keep the production source/container unchanged and verify that explicitly. If staging checks fail, restore all three verified originals and the prior Flutter bundle, restart staging and recheck. Canary/production remain separate reviews/deployments.

## Open configuration

No Gemini key was present in the audited production or staging environment. Configure the existing `GEMINI_API_KEY` secret outside source before claiming live classification coverage. Provider-unavailable review persistence is tested; actual external Gemini responses were not tested. Owner-supplied Malayalam/Manglish blocked-word lists have not arrived; the database/admin import mechanism and English seeds remain available. No language list or credential was invented. Production Redis secret migration/rotation is still the separate security phase. Polling cadence and job reactions remain the later performance/job phase.

## Status

| Area | What passed | Logs / evidence | Still open |
|---|---|---|---|
| Safety/backend | 17 real local integration checks; 11 unit checks | local/unit logs; safety integration test | External Gemini credentials/responses and owner language list |
| Privacy/Join | Server projection, cached reads, explicit consent, cross-device fixture | local integration + Flutter logs | Device/staging verification after reviewed deployment |
| Flutter | 18 community tests; no analysis errors/warnings | Flutter/analyze logs; companion patch | 37 info notices; unrelated job-like failure not in this phase |
| Release preparation | Three-module payload and exact patch/readback checks | staging base hashes, staging patch and payload | Owner review before staging deploy; no deployment performed |
| Production | No source/config/container writes | Local-only implementation scope | Later canary/production reviews and security phase |
