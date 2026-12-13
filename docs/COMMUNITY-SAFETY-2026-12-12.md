# Community safety — phase 2, 12 December 2026

Extends the existing community implementation from the website workspace and isolated staging service. No second chat store or UI was built. The [audit PR](https://github.com/medbiomate/trikonet_backend/pull/1) established that production still uses the legacy service; the Gemini-free safety release is now deployed to isolated staging following owner authorization. Full community V2 is not deployed to production.

## Behavior added or corrected

- Blocked language goes through the database-backed mask/strike pipeline instead of being rejected before processing. Original and cleaned bodies are retained separately, and public projections omit originals. Configured clinical allowlist terms and innocent whole-word substrings remain unchanged.
- Owner decision: remove Gemini/AI moderation from community chat. No chat content is sent to an AI provider, no API key is required, and no AI classification/retry jobs are created. Masked messages persist a manual-review flag in the same message write; scam messages remain hidden for admin review. Existing historical AI-review rows remain available to administrators without any automatic processing or destructive cleanup.
- The Redis send path enforces at least ten seconds in launch mode even if stored configuration contains a smaller value. The existing atomic 100/user/community/IST-day cap remains active for staff as well; staff bypass the interval only. Quotas remain OFF by default.
- Feed GET no longer creates membership, so merely reading a community cannot grant shared-community photo access. Explicit `POST /communities/:id/join` requires `consent:true`. `GET /communities/membership` reads the signed-in user's memberships for cross-device restoration. Sending remains an explicit participation action and preserves the existing join-on-send compatibility behavior for installed clients.
- Flutter now calls the explicit Join API, syncs previously stored explicit consent and restores server memberships on another device. Offline/legacy reads retain device consent. A Join falls back to the legacy feed only on 404/405, never on ambiguous failures. Enhanced chat delegates blocked terms to the backend; legacy chat retains its local rejection until the enhanced response is present. No widget sizes, colours, fonts, labels or icons changed.

## Existing code preserved and Git baseline

The GitHub backend baseline did not contain the deployed community files or the existing local enhanced community directory. This PR brings those existing modules, word-list attribution, migration and unit tests under version control as prerequisites. It does not replace the GitHub server with a different local server or activate the V2 switch there. The shared service already includes quota/trust/licence/job hooks from earlier local/staging work; those are preserved rather than rebuilt or deployed as additional phases.

The actual proposed staging delta is only four pre-existing files: `community-chat/service.mjs`, `repository.mjs`, `limits.mjs` and `runtime.mjs`. `community-safety-staging.patch` shows that delta against the audited staging bytes. `community-safety-staging-base.json` records their expected SHA-256 hashes. The full reused migration is included for local reproducibility; it must **not** be rerun as part of this four-file staging rollout. It includes earlier feature tables and historical-job handling outside this phase.

The Flutter app has no Git repository. Its exact three-file companion change, including regressions, is in `community-safety-flutter.patch`; `community-safety-flutter-base.json` records the original hashes. It is already applied locally. Both backend and Flutter patches were applied to fresh copies of their expected originals and the full resulting bytes matched the proposed files. The local backend's source files were also updated from a verified recovery copy; all other existing local work is preserved.

## Validation

Run `node scripts/test-community-safety-local.mjs`. It creates disposable local PostgreSQL and Redis processes bound to 127.0.0.1, initializes the migration, uses synthetic identities, and deletes its databases/files/processes on completion. It requires PostgreSQL tools (`PG_BIN_DIR`, default Homebrew PostgreSQL 16) and `redis-server`/`redis-cli`. It never connects to a remote DB or API. The test itself independently refuses a non-loopback URL or a database other than `medbiomate_community_safety_test`.

Fresh results:

- Real local PostgreSQL/Redis: 13 subchecks plus parent, 14 reported passes, no failures/skips. Covers atomic launch slow mode/cap and staff behavior; editable blocked/allow/scam lists; exact §15 contact/clinical strings; original/clean storage; new-account links/photos and recruiter exemption; explicit consent and shared-photo boundary; privacy after cached reads; reported photos; ordinary/weighted reports; daily strike penalties and weekly mute; ban check ordering; absence of AI/external classification calls or new AI jobs, including replies/reports and maintenance; durable manual review until administrator approval.
- Backend regression units: 11 passed (policy/filter, admin authentication/CSRF and signatures, signed-avatar privacy/revocation, legacy community behavior).
- Flutter `test/communities_test.dart`: 18 passed, including cross-device membership restoration and server delegation of blocked terms. Prior Join tests now distinguish a membership metadata read from a conversation read or join mutation.
- Targeted Flutter analysis: no errors/warnings; 37 informational style/material import notices remain.
- Proposed backend modules pass Node syntax checks. Both release patches pass exact application and full byte readback verification.

Logs are local in the website workspace `tmp/community-safety-20261212/`: `community-safety-local.log`, `community-safety-unit.log`, `community-safety-flutter.log`, `community-safety-analyze.log`. Updated no-AI results are in `community-no-gemini-local.log` and `community-no-gemini-unit.log`; prior AI checks are historical and superseded. The former staging-only HTTP/AdMob integration suite is not claimed as a fresh pass. The audit's unrelated job-like failure remains for its own phase.

## Review and staging rollout

Owner authorized deployment on the next turn. The four-module Gemini-free release was deployed to `mb-community-staging-node` after verifying the audited base hashes and saving complete recovery copies. Proposed source was verified by full readback and syntax checks; staging health returned 200 and anonymous private routes returned 401. Production source and its container identity were unchanged by this safety release.

Real deployed-module checks used an injected synthetic room and identities in the isolated staging DB/Redis, never a real community or candidate. Contact masking, manual-review persistence, slow mode, privacy projection and absence of AI work passed; all synthetic rows/counters were removed. A separate temporary canary worker using the isolated staging DB/Redis also passed these checks and was removed. The staged Flutter preview was rebuilt and deployed with served bundle hashes verified. Both previews and backend have retained rollback copies.

The prepared payload and expected hashes remain in the release artifacts. Recovery for the four staging modules is `/srv/medbiomate-rebuild/staging/community-chat-20261210/recovery/community-safety-no-ai-20261212-155407`. Local deployment evidence is `tmp/community-safety-20261212/deployment/deploy-reviewed.log` and `tmp/walk-in-chat-20261212/staging-check.log` in the website workspace. The full migration was not rerun and the full enhanced community system was not deployed to production. The separately requested walk-in session-route fix has its own PR/deployment record.

## Open configuration

Gemini moderation was explicitly rejected by the owner after the original PR. Its provider client, classifier hook, queue producers and retry loop have been removed. This supersedes Appendix A §10 step 6 for community chat only. Existing ATS/recommendation Gemini features are outside this change. Owner-supplied Malayalam/Manglish blocked-word lists have not arrived; the database/admin import mechanism and English seeds remain available. No language list or credential was invented. Production Redis secret migration/rotation is still the separate security phase. Polling cadence and job reactions remain the later performance/job phase.

## Status

| Area | What passed | Logs / evidence | Still open |
|---|---|---|---|
| Safety/backend | 14 real local integration checks; 11 unit checks | local/unit logs; safety integration test | Owner language list |
| Privacy/Join | Server projection, cached reads, explicit consent, cross-device fixture | local integration + Flutter logs | Device/staging verification after reviewed deployment |
| Flutter | 18 community tests; no analysis errors/warnings | Flutter/analyze logs; companion patch | 37 info notices; unrelated job-like failure not in this phase |
| Staging deployment | Four modules deployed with verified recovery/readback; health/auth and synthetic-room safety checks passed | staging base hashes, deployment log and staging checks | Full community V2 production rollout remains separate |
| Production | No source/config/container writes | Local-only implementation scope | Later canary/production reviews and security phase |
