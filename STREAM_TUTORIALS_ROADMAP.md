# Cloudflare Stream Tutorial Videos — Phased Rollout

> Play tutorial videos (portrait or landscape, with audio, minutes long) built
> on **Cloudflare Stream**, replacing nothing: the existing R2 diagram system
> and R2 short signal/play clips stay as they are. This document is the single
> tracker for where the rollout currently stands. Update the status markers in
> the same commit as the work they describe.

## Status and evidence rules

- [x] means the implementation exists in `main` **and** the named verification
  evidence was collected. Production evidence is recorded only when verified
  against the live Cloudflare account, never inferred from local code.
- [ ] means implementation, configuration, deployment, or live verification is
  still outstanding.

## Decisions (locked 2026-12-05)

- **Playback:** native `<video>` + vendored `hls.js` (no iframe player), so
  controls match app styling and integrate with presentation mode. Safari uses
  native HLS; other engines use hls.js.
- **Ready signal:** Stream webhook → `/videos/webhook` (signature-verified),
  not polling.
- **Limits:** no per-play count/length caps for now. Server still clamps
  `maxDurationSeconds` to 60 minutes per upload. Revisit when the first
  Stream invoice arrives (storage ≈ $5/1,000 min stored; delivery ≈ $1/1,000
  min watched).
- **Authority model:** D1 owns pointers (`team_tutorial_videos`), Stream owns
  bytes — the same pattern as diagrams (D1 + R2). The permanent play media ID
  (`mediaIdForPlay`) is the identity; Stream's `uid` identifies each asset.
- **Player gating:** `releaseAllowsTutorial()` reuses the release's
  `diagramMediaIds`, which is the media-ID set of **every released play**, so
  tutorials fail closed for unreleased plays with no release schema change.
- **Not changing:** diagrams stay R2+D1; short silent signal clips stay on the
  R2 clip pipeline; tutorials are online-only (Stream cannot be service-worker
  cached) and the service worker bypasses `/videos/` entirely.

## Phase 1 — Server foundation and live upload smoke

- [x] D1 migration `0045_team_tutorial_videos.sql` (pointer table, media and
  webhook-UID indexes) and registration in `scripts/critical-d1-schema.mjs`.
- [x] `functions/_lib/stream.js` — Stream API client, webhook HMAC
  verification, WebCrypto RS256 playback-token signing, playback URLs.
- [x] `functions/_lib/tutorial-videos.js` — pointer row lifecycle
  (pending insert, webhook advance, list/index, delete).
- [x] `POST /videos/upload-url` — staff-only direct-upload URL minting
  (`requireSignedURLs: true`; bytes go browser → Stream directly).
- [x] `POST /videos/webhook` — session-exempt in `functions/_middleware.js`,
  rejects invalid `Webhook-Signature`, ignores unknown UIDs, advances rows to
  `ready`/`error`/`processing` and records orientation + duration.
- [x] `GET /videos/manifest` — per-play list (staff see all statuses, players
  only `ready` + release-allowed; 404 for unreleased) and ready-media index.
- [x] `DELETE /videos/manifest` — staff delete: Stream asset first, then the
  pointer row.
- [x] `GET /videos/token` — short-lived (6 h) locally signed playback JWT with
  the diagram-equivalent access gate.
- [x] Service worker: `/videos/` added to the private-data bypass (SW v2019).
- [x] Contract test `tests/tutorial-videos-contract.test.mjs` (registered in
  `scripts/unit-tests.json`): role gates, webhook signature/replay rejection,
  unknown-UID acknowledgment, release filtering, JWT verification, delete
  ordering — all passing locally.
- [x] Cloudflare configuration: create the Stream-scoped API token, signing
  key, and webhook, and set all six Pages secrets
  (see CLOUDFLARE_AUTH.md → "Cloudflare Stream tutorial videos").
  `scripts/setup-stream-secrets.sh` automates everything after the token:
  it prompts for the token without echo, creates the signing key, registers
  the webhook, and sets all six Pages secrets.
  Verified 2026-12-05 by a live direct upload, webhook-ready transition and
  200 response for a signed HLS manifest.
- [x] Migration 0045 applied to production D1 on 2026-12-05 (`wrangler d1
  migrations apply bcoffense-db --remote`); the read-only physical probe
  passed: 18 tables, 19 indexes, 6 triggers including `team_tutorial_videos`.
- [x] Deployed via `./scripts/deploy-cloudflare.sh` on 2026-12-05; production
  source verified at commit `07fc7cd8`. Live smoke of the fail-closed
  behavior: `/videos/manifest` and `/videos/upload-url` return 401 without a
  session; `/videos/webhook` returns 503 `Webhook is not configured.` until
  `STREAM_WEBHOOK_SECRET` is set.
- [x] Verify a coach can mint an upload URL, upload a tutorial, and see the
  webhook move it to `ready`. A signed HLS manifest returned 200 in the live
  check. Actual signed playback was verified in Safari in Phase 3.
  - 2026-12-05 live attempt: the webhook rejected an invalid signature with 403
    rather than the unconfigured 503, and a coach successfully minted an
    upload URL. The browser blocked the upload under the production CSP; the
    temporary pending test row was removed.
  - After the CSP fix, a five-second synthetic video with audio uploaded and
    advanced to ready. Its signed HLS manifest returned 200, and the test row
    was removed.
- [ ] Independently confirm removal of the synthetic test asset in Stream.

## Phase 2 — Coach upload UI (live verified)

- [x] New client module `js/play-videos.js` (global `window.playVideos`:
  list/upload/remove/playback/index; added to `index.html` load order after
  `play-clips.js`, `LOCAL_ASSETS` in `sw.js`, SW v2021, AGENTS.md export
  manifest + load order).
- [x] Play editor "🎥 Tutorial Videos" section (staff-only, saved plays only):
  pick file → `POST /videos/upload-url` → direct upload to Stream with live
  progress → `processing` status → bounded 10 s polling (≤5 min) flips it
  `ready` when the webhook lands; per-video delete with confirm. A 503
  (secrets not configured) renders an honest "not configured yet" state and
  hides the upload action.
- [x] Upload failures surface as explicit error toasts that tell the coach to
  keep the original file; no silent retries. (A durable offline outbox does
  not apply here: one-time Stream upload URLs must be minted online.)
- [ ] Consider tus resumable uploads if coaches hit the ~200 MB basic
  direct-upload ceiling with long recordings (client already rejects >200 MB
  with a clear message).
- [x] Playbook table and card 📘 badge for plays with ready tutorials
  (`GET /videos/manifest` index mode, lazily warmed once per session after
  auth; quiet when Stream is unconfigured).
- [x] Live verification after secrets: upload from the play editor, watch the
  row advance to `ready`, confirm the badge appears.
  - A later real-file attempt showed "Only coaches may change media" while the
    editor still displayed a coach. After coach access was restored, the
    workspace synced and a real video on Open Jordan Nixon reached ready and
    displayed its playbook badge on 2026-12-05.
  - The user subsequently uploaded a video with audio from desktop and
    confirmed that both video and sound worked on their phone.

## Phase 3 — Player playback (live verified)

- [x] Vendored `hls.js` 1.7.4 (`js/hls.min.js`, minified like
  `lz-string.min.js`; `.prettierignore` already covers `*.min.js`). Loaded
  lazily by the viewer only on engines without native HLS (Safari plays
  natively); excluded from the eager shell and the service worker precache.
- [x] Deferred tutorial viewer `js/play-video-viewer.js` (feature-loader
  bridges `openPlayTutorialViewer` / `openPlaybookTutorialViewer` /
  `openScriptTutorialViewer`): native `<video controls>` with audio,
  portrait/landscape aware sizing (orientation hint, then real pixel
  dimensions), multi-video prev/next/select, and signed-token refresh — a
  token within 60 s of expiry is re-minted transparently on resume or fatal
  network error, preserving position and play state.
- [x] Surface wiring: playbook 📘 badge is a watch button; script Coach
  Grid and player practice cards get 🎥 buttons (index-warmed re-render like
  clips); play presentation gets a header 🎥 button and a detail-panel
  "Tutorial Videos" section with per-video Watch buttons; the play editor's
  ready rows get a Watch button for coach verification.
- [x] Online-only messaging with distinct checking / unpublished /
  offline / load-error (plus unconfigured and still-processing) states, per
  the player-media copy standards. Player-facing surfaces only advertise
  tutorials the release allows (`/videos/manifest` filters the index and
  per-play lists server-side).
- [x] The user signed in as a player and confirmed video and sound playback
  for an already-released play on 2026-12-05.
- [x] Recheck native Safari signed playback and the indexed tutorial manifest
  on 2026-12-06. The player played Open Jordan Nixon in Safari. After the D1
  media index backfill, the authenticated tutorial manifest listed two released
  plays with ready videos.
- [x] Verify the released-play gate with a two-role live test.
  - The gate is per released play, not per video: a new tutorial for an
    already-released play can become visible as soon as it is ready, without
    another publish. The before/after test therefore used an unreleased play.
  - On 2026-12-05, the coach reported a test tutorial ready and the hidden
    test play absent from the player UI. The VS Code browser later showed the
    play as visible among 97 local plays, but a read-only production check found
    96 plays and no test play in either the current workspace or release.
    After comparing both copies and backing up the local workspace, the user
    approved its republish. The published workspace matched the backup, and
    both it and the player release contained 97 plays including the visible
    test play. The user confirmed its video and sound worked on a player device.
    In a subsequent test, the approved hidden publish contained 97 workspace
    plays but only 96 released plays, excluding the test play. The user showed
    the test video's direct token URL returning "Tutorial video not found."
    while hidden, then confirmed that the same player account received a token
    after the play was restored and republished. The restored workspace matched
    the local backup and both workspace and release contained 97 plays. Keep
    the test play and video until the user separately approves their removal.
  - The republish reported readiness warnings: 20 of 43 diagrams ready,
    43 clip gaps, no player quiz source, and no published signal clips.
    A later snapshot check found those 43 rows in one coach-side saved script
    still marked player-visible, but the current player release contains no
    scripts because its plays do not match the current playbook. The media
    readiness report counts the coach-side script rather than the filtered
    release, so those counts did not describe current player script gaps. The
    publish and media inventory reports now check the verified player release
    instead; an unavailable or changed release is reported as an error rather
    than an empty success. Quiz and signal readiness still need separate review.
- [x] Resolve the 2027 player Playbook count discrepancy while retaining
  coach-owned practice material. A read-only check on 2026-12-05 found 96 plays
  in the published coach workspace and 130 in its corresponding player
  release. The extra 34 unique media IDs came from a player-visible saved
  script, not the current playbook or game plan; none matched a current
  playbook formation and play name in that snapshot. The user chose to exclude
  plays outside the current playbook from future player releases while
  retaining the coach's saved scripts, and approved the resulting removal of
  the old practice script from player access. After deployment and release
  rebuild, the current release contained 96 plays and no practice script; the
  user confirmed the player count and tutorial video/audio playback. A
  comparison of published workspace data before and after the republish found
  no changes other than export metadata. Existing homework snapshots and
  already-started quiz sessions are separate records and are not rewritten.

## Phase 4 — Ops and lifecycle

- [x] Media Inventory report includes tutorial pointers vs Stream assets.
  - A read-only, team-scoped comparison reports missing pointers, tagged
    unlinked assets, and stale uploads; capped or ambiguous scans never claim
    complete missing/unlinked counts. Findings are snapshots, not permission to
    delete assets. On 2026-12-05, the production coach report returned a
    complete scan with zero pointers, assets, missing, unlinked, or stuck
    tutorials. This does not independently verify each deleted Stream UID.
- [x] `workers/media-health-monitor.js` reconciles `team_tutorial_videos`
  against the Stream API (missing assets, stuck `uploading`/`processing`
  rows, orphaned Stream assets with no pointer).
  - Implemented with the Worker Stream binding and team-scoped D1 comparisons;
    the scheduled production run completed at 21:17 UTC on 2026-12-05 with a
    complete Stream scan and zero pointers, assets, missing, unlinked, or
    stuck tutorials. The overall run still needs attention for three stuck
    non-Stream uploads. Account scans capped at 1,000 or with ambiguous
    ownership are partial, not proof of missing/unlinked assets. Stream errors
    are surfaced without interrupting the diagram and clip checks; the monitor
    never deletes tutorials.
- [ ] Provide a safe review and manual removal workflow for tutorials retained
  after a play is deleted.
  - Decision: keep the Stream asset and pointer when deleting a play; never
    cascade deletion. A media ID can remain referenced by saved scripts,
    releases, and other season data. Review must preserve those references and
    surface failed removals rather than silently losing them.
  - The inventory can list retained tutorial pointers and matches on this
    device, including pointers whose play is no longer in its playbook or saved
    scripts. This is read-only evidence, not a complete reference check or
    permission to remove anything. Cross-season reference checks and a safe
    removal workflow remain open.
  - A read-only production check on 2026-12-05 found three ready tutorial
    pointers; all three media IDs were present in the current player release.
    No asset was removed. This check did not establish Stream asset health or
    cover archived releases, other seasons, or offline devices.
  - The pointer review now shows whether each media ID was in the checked
    player release. This is a snapshot, not permission to remove it. The user
    chose to preserve videos whenever all references cannot be verified,
    including references on offline devices.
- [ ] Cost guardrail review: storage/delivery minutes from the Stream
  dashboard; add per-play caps if needed.
  - On 2026-12-05 the dashboard showed three videos and 0 of 8,000 storage
    minutes used. The user shared an invoice showing prorated Stream capacity
    and a separate Images charge. The user confirmed the chosen Stream
    capacity; the next renewal amount has not been verified.
  - The last-24-hour delivery chart displayed zero despite reported playback.
    Recheck longer-term delivery usage and reporting before setting caps.
    Cloudflare lists storage at $5/month per 1,000 minutes of capacity and
    delivery at $1 per 1,000 minutes delivered. Unfinished direct-upload URLs
    reserve their maximum duration until upload completion or expiry, and
    buffered video counts toward delivery:
    https://developers.cloudflare.com/stream/pricing/

## Phase 5 — Cloudflare Images (deferred, independent)

- [ ] Decide: serve resized/AVIF diagram variants (playbook thumbnails) via
  Images transformations with R2 staying canonical. No migration of diagram
  bytes; the R2+D1 diagram system remains the authority.
