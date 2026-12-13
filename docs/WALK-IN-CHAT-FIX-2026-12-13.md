# Walk-in interview chat — 13 December 2026

The interview details page embedded a small conversation panel and immediately loaded it. Walk-in message routes also bypassed the backend's shared-session refresh middleware. A session created or revoked on another worker could therefore be missing or stale in that chat, despite the user being signed in. Flutter then hid the API error because it handled DioException while the API wrapper throws ApiFailure.

The details page now has a normal chat entry. Tapping it opens a separate full-screen conversation for that interview ID only, using the existing CommunityMessageTile bubbles. No chat is fetched on the details page. The screen retains ten-second visible-route polling, own-message deletion and draft retention on failure. Switching accounts/interviews discards old content and late responses; an older poll cannot replace a freshly acknowledged send. API errors now display their actual message and support retry.

The backend fix adds `walk-in-jobs` to exactly one private-session route regular expression. No message tables, records or authentication permissions changed. `walk-in-session-patch.mjs` refuses unexpected source, applies that one-line change and supports an already-patched source. The complete server was captured for both environments before edits, and the resulting full source was verified against the proposed bytes. Original/proposed hashes are in `walk-in-session-server-hashes.json`; the exact deployed-server deltas are the staging/production patches. The Git baseline's server is different from the deployed server, so it is deliberately not overwritten with a full snapshot.

The Flutter app is not a Git repository. Its exact three-file companion patch and original hashes are included in this PR. It is applied in the existing app folder. This PR is stacked on the prior community-safety branch because that source baseline was absent from GitHub. It does not build another chat backend or change the approved shared widgets.

## Validation and deployment

- Three Node checks pass: existing room authentication/isolation/persistence/deletion, exact session-route patch and route coverage, and a simulated cold worker receiving a shared session.
- 35 Flutter tests pass across walk-in chat, walk-in cards/alerts and community chat. Includes entry-only navigation, full-screen normal tiles, selected-interview path, logout/interview response isolation, visible API errors/retry/draft preservation, refresh/send race and narrow-phone keyboard layout.
- Targeted analysis: no errors or warnings; nine informational notices remain. Both staging and local-preview release web builds succeeded.
- The shared-session failure was reproduced through real HTTP on isolated staging: a newly inserted synthetic session, created after the worker had started, was ignored before the patch. After the patch the route observed it and immediately observed its revocation. The synthetic session points to no candidate account, so no real account or interview messages were used.
- A separate temporary canary worker, bound to loopback port 18093 and using only isolated staging DB/Redis, passed the same HTTP/session and synthetic safety checks and was removed afterwards. Safety checks used an injected synthetic room, never a real community or interview.
- The Gemini-free community safety release is deployed to `mb-community-staging-node`. Contact masking, manual review persistence, slow mode, hidden-profile projection and absence of AI jobs were verified against the deployed modules. The full community V2 system has not been deployed to production.
- The staged web preview on loopback port 18092 and local preview at `http://127.0.0.1:5180/preview` serve the rebuilt app; served bundle hashes matched the proposed builds. The previous web container and previous local bundle are retained for rollback. Read-only browser inspection confirmed the local preview loads; this browser is signed out, so no authenticated device/UI run is claimed.

The live walk-in API rollout is limited to the verified one-line session fix, after local → staging → isolated canary verification. Both existing production workers share the source mount and must be restarted in order. Health checks use the standalone production listener on port 4173; staging uses port 3000. An initial readiness probe used the wrong production port; it did not establish success and the original source was restored. The corrected bounded probes are used for the final rollout. Final status is recorded in the local deployment log.

## Evidence and rollback

Local task evidence is in the website workspace `tmp/walk-in-chat-20261212/`: Flutter/analyze/build logs, `staging-check.log`, `canary-check.log`, `web-deploy.log` and `deploy-production-session.log`. The complete originals/proposals are under `recovery/walk-in-chat-fix-20261212/`; production and staging also have verified server recovery copies on the VPS. No private source snapshot, credential, customer message or candidate data is committed.

Rollback the session fix by restoring the corresponding complete verified `server.original.mjs`, checking full readback/syntax and restarting only its affected workers. Retain all current messages. Roll back staged UI by restoring the preserved previous web container, and local preview by restoring the preserved build directory. An installed Android/iPhone app needs a new app build for the full-screen UI; the server-side sign-in correction does not require reinstalling the current app. No app-store publication or physical-phone test was performed.

## Status

| Area | What passed | Logs / evidence | Still open |
|---|---|---|---|
| Backend | 3 Node checks; real staging session creation/revocation and isolated canary | Node tests; staging/canary logs | Physical-phone signed-in verification |
| UI | 35 Flutter checks; two web builds; exact served hashes | Flutter/build/web logs; companion patch | Installed native app update for the new screen |
| Safety release | Gemini-free modules verified in isolated staging | Safety deployment log and staging check | Full community production rollout remains separate |
| Live session fix | One-line source patch and per-worker health/auth gates | Final production deployment log; full hash manifest | No real-account test messages sent |
