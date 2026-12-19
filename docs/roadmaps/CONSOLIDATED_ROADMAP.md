# BCOffense Active Roadmap

Last updated: 2026-12-06

This is the active queue only. Completed planning tracks have been removed;
their durable implementation contracts live in `docs/architecture/ARCHITECTURE.md`, `AGENTS.md`,
and the code/tests they produced.

## Season rollout gate

- [x] Implement administrator-confirmed New Season creation, selected returning
  roster and empty playbook, isolated device stores, selective archived-play
  import, and fresh season-scoped diagram/video uploads. Chromium and iPad
  WebKit cover the complete flow and preserved old-tab storage.
- [x] Complete the pre-deployment release-quality gate, back up production D1,
  and apply migration 0043.
  - Verified 2026-11-29: the private backup restores locally, all 43 migrations
    and four retention triggers pass production preflight, and no season,
    transition, or retention cutover exists. Foreign keys are clean.
  - Every deployment remains gated by the full quality suite, the matching
    media-health Worker at 100%, and verified Pages source. Worker authorization
    is separate from Pages. Deployment must not create a season or reset the
    live workspace.
- [x] Run a 15-minute live pilot with two real player accounts on a phone and
  an iPad: accept invite, sign in, open the assigned practice, view diagrams
  and clips, take a quiz, refresh, sign out, and sign back in.
  - Completed 2026-11-28: Player 1 passed the phone flow; Player 2 passed the
    iPad Safari and installed-PWA flow, including cached offline diagram
    rendering. Both accounts passed practice, diagram, clip, quiz, refresh,
    logout, and relogin checks. Coach publish status showed no missing or
    stale practice media gaps.
- [ ] Publish one representative practice and use the coach publish status to
  resolve every missing/stale player-visible diagram or clip before invitations
  go to the full roster.
- [x] Rotate every staff `AUTH_*_PASSWORD_SHA256` secret to the PBKDF2 format
  documented in `CLOUDFLARE_AUTH.md`; the legacy SHA-256 format remains only as
  a temporary compatibility fallback.
  - On 2026-11-28, Admin and Coach secrets were rotated. The script used then
    exposed the entered password to local process arguments; it has since been
    hardened locally. `AUTH_LEGACY_STATIC_STAFF_ENABLED=false` disables both
    shared staff logins, not only SHA-256. A named administrator signed in;
    shared login after retirement was not verified and should remain disabled.
- [x] Confirm the Cloudflare D1/KV bindings and production email sender are
  available; retry the pilot with a normal cellular connection.
  - Cloudflare check 2026-11-28: Pages project `bcoffense`, D1
    `bcoffense-db`, KV `bcoffense_sync`, and R2 `bcoffense-clips` are
    available. The cellular pilot was retried and passed.
  - Live email delivery verified 2026-12-03: a password-reset email sent
    through Resend (production `RESEND_API_KEY` / `EMAIL_FROM`) reached a
    school (burkecatholic.org) inbox, not spam. Decision: stay on Resend.
    Cloudflare Email Sending is still Beta, Pages Functions cannot use the
    `send_email` binding (it would need a small send Worker or the REST API),
    sending to players needs Workers Paid, and no sending domain is onboarded.
    Revisit only if Resend becomes a problem.
  - Production D1 season foundation 2026-11-28: a 6.5 MB pre-season backup was
    exported, migrations 0033–0042 were applied, foreign-key check returned
    clean, and no season, transition, or reviewed-media copy row was created.
- [ ] Record the pilot’s issues here only if they block the core coach-to-player
  path. Everything else belongs in a later product pass.

## Shipped 2026-12-02 (SW v1904–v1939)

- [x] Playbook: selection, refresh view, collections, and transfers preserved.
- [x] Call Sheet: formatting and view controls, opposing-hash alignment and
  sorting, display choices on refresh, cell-note drafts, category targets and
  identity/orientation, print preview matching print, indented print wrapping,
  and failed-write capture for review.
- [x] Index Cards: saves, manual printing, family formatting, reordering,
  automatic custom-bucket links, print-capacity measurement, and calls kept
  after a playbook refresh.
- [x] Wristband line calls proportional in print; script/wristband and call
  sheet integration handoffs protected; iPad touch coverage for the script
  library.

## Shipped 2026-12-03

- [x] Wristband cell editor: hide or remove vowels from a single word of one
  cell, and remove vowels from a whole cell, without touching other cells.
- [x] Wristband text color: every swatch shows its color, custom colors, a
  background change no longer overrides a chosen text color, and printing keeps
  a chosen text color (it was being forced back to black); shift/motion red
  options are unaffected.
- [x] 3-column wristband: 60 plays on a wider card (6.6 x 2.6 in print
  profile), saved with the wristband; older 40-slot wristbands are unchanged.
  Cards can be lettered (A11, B11...) or numbered continuously; each column
  can have its own tint with alternating row shading.
  Also prints on a 6 x 4 in index card (default for 3-column): two per letter
  sheet to cut, or one per page on 6 x 4 card stock.
- [x] Play relationships: "Opposite" and "Same as" with a fuzzy-search picker,
  mirror-name suggestions (Rip/Liz, Rex/Lex, Rt/Lt), "Save & add opposite",
  and one-click placement from a wristband cell. Also: relations round-trip
  through CSV (Opposite / SameAs columns, matched by call within the file),
  the cell editor has Opposite / Same as buttons for touch, a newly created
  play offers "Add details" in the full editor, and call sheets / game plans
  renumber when the loaded wristband is renumbered.
- [x] Storage durability (2026-12-03): the app asks the browser for persistent
  storage (Storage Information says whether it was granted), checks queued
  media for files Safari discarded at startup and flags them for review, drops
  unreadable cached diagrams so they re-download, and records the server's
  HTTP status and reason for each failing upload (shown in the sync details;
  failed diagram and video verifications are logged server-side).
- [x] Release quality gate: about 7 minutes instead of 20 (same checks, run in
  parallel).
- [x] Release gate hardening: the gate now runs from an exported snapshot of the
  deployed commit (working-tree edits cannot contaminate it), and a WebKit iPad
  batch failure gets one isolated rerun of just its failing tests; a pass is a
  loud, logged FLAKE (`.gate-artifacts/flakes.log`), a repeat failure still fails.
- [x] Wristband play library: Select mode with "Select all N" (every match,
  not just the rows loaded), click-to-select rows, and "Add selected" that
  fills the card and can continue on new cards; duplicates are skipped.
- [x] Playbook: an opposite / same-as marker beside the play name (table and
  cards) that explains itself and leads to the relations.
- [x] Held media warnings can be cleared: the dock and the Needs attention chip
  offer "Review held media", where a coach can retry one file, download it, or
  remove it for good. Retry previously skipped held files, so the warning
  could never clear. Other teams' files are never shown; files with no recorded
  origin are shown to administrators only and cannot be uploaded.

## Recovery and sync safety

### Architecture audit checklist

Opened 2026-12-06 from the audit of `98a5f02f`. Work in the order below. A
checked implementation item means its focused tests passed. The release
checklist records deployment and live verification separately.

**1. Protect coach work**

- [x] Preserve other coaches' changes across consecutive publishes before local
  refresh. Regression tests cover unrelated edits, same-area holds, and
  confirmation against the exact reviewed revision.
- [x] Require confirmed writes before Game Plan or Scouting reports success.
  Fault tests cover both Game Plan writes and Scouting chart, archive, restore,
  and import failures. Retrying keeps existing work intact.
- [x] Journal coach edits as soon as the workspace unlocks. Hydration and local
  compatibility repairs do not schedule a publish. Browser regressions cover
  reload with pending work, ordinary and first-season edits around a restore,
  and a second tab's saved edit arriving during the workspace download.
- [ ] Put authored records and pending sync intents in one local transaction.
  Move one artifact at a time and verify existing records before switching.
  - [x] Pilot with the player announcement. The text and its sync intent commit
    together. Tests cover transaction abort and retry, account changes,
    reload, competing tabs, the journal upgrade, and an announcement changed
    after a restore preview.
  - [x] Save a playbook retry marker in the same IndexedDB transaction as
    eligible playbook edits. Rebuild the pending journal on startup and
    flag a changed account or revision for review. Other records remain open.
- [x] Give unnamed Scripts and Wristbands a local recovery checkpoint with
  explicit resume. Keep those checkpoints out of the Library and player release.
- [x] Require verified workspace reads for portable exports. Report the actual
  record count and disclose diagrams that could not be included.
- [x] Verify a staged device restore against the signed-in account, team and
  season scope, and the reviewed local snapshot before applying it.
  [Staged restore tests](../../tests/staged-restore-contract.test.mjs)
- [x] Verify portable export records with a SHA-256 manifest before restore.
- [x] Rehearse recovery against a frozen SQLite fixture and 11 object copies.
  See [mobile audit](../audits/MOBILE_AUDIT.md#verification-log) for scope and timing.
- [ ] Drill recovery in an isolated
  environment from a matched D1 point in time, workspace and release objects,
  and referenced media. Record the recovery time and data-loss window.

**2. Enforce account and workspace boundaries**

- [ ] Make workspace reads side-effect-free and put legacy repair behind an
  explicit authorized operation.
- [ ] Enforce coach grants by operation, team, season, and resource. Exercise
  read-only, delegated editor, publisher, and administrator workflows.
- [x] Reuse the verified session across middleware and the migrated player
  release, quiz, media, leaderboard summary, and notification count routes.
  [Session contract](../../tests/session-epoch-contract.test.mjs)
- [ ] Extend request-scoped verification to the remaining routes. Distinguish
  temporary service failures from rejected sessions and preserve local
  recovery through an outage.
- [ ] Define the trusted offline window and coordinate account changes across
  tabs. Verify immediate local lock on a shared device.
- [ ] Commit invitation and reset changes with token consumption and session
  revocation. Reserve login attempts atomically. Verify the deployed
  shared-account switches and finish recovery and MFA for named administrators.

**3. Make player delivery reliable and fast**

- [x] Use one validator for player release `200` and `304` responses. The route
  test verifies an unchanged refresh skips the R2 read and a head change
  during a download cannot mix the response body and validator.
- [x] Reuse the player release when a coach edit leaves player-visible content
  unchanged. The publish contract checks that the existing release revision is
  retained and no new release object is written.
  [Season media release tests](../../tests/season-media-release.test.mjs)
- [ ] Verify release reuse on an ordinary coach-only save in production.
- [ ] Apply each new player snapshot atomically, retain valid downloaded media,
  and discard late refreshes from older releases or accounts.
- [ ] Acknowledge the commit before media readiness checks. Bind alerts to the
  team and published release, and verify retries deliver one alert per update.
- [x] Authorize player diagrams, short clips, and tutorials against the active
  release's media index. D1 migration `0046` is live. The current release was
  indexed from its verified bytes, and a signed-in Safari player could open a
  published diagram and was denied an unreleased one.
  [Media index tests](../../tests/player-release-media-index-contract.test.mjs)
- [ ] Preserve script-specific player fields such as rep counts and pin
  verified quiz starts to the source season.

**4. Improve startup and interaction time**

- [ ] Measure time to usable workspace, durable local save, committed player
  release, and player apply on representative phones and iPads.
- [ ] Open a verified same-account, same-season local workspace while checking
  freshness. Preserve first-login and account-switch safety checks.
- [x] Defer coach-only tools and styles during player startup. Verify that a
  later staff login loads those assets for offline use and that the player
  Playbook stays free of coach panels.
  [First-load browser tests](../../tests/specs/09-first-load-hydration.spec.js)
- [x] Send fresh coach web sign-ins directly to the current season. Local
  WebKit covered the cold-load path, and the sign-in contract covers the
  season redirect and fallback when the lookup fails.
  [Sign-in tests](../../tests/auth-login-workspace-contract.test.mjs)
- [x] Test a waiting service worker with queued work and simulated active sync.
- [ ] Profile other inactive
  tools before moving them out of the startup shell.
- [x] Profile 96-row synthetic practices and defer closed assignment grids.
- [ ] Profile real Script workloads and reduce row rendering and synchronous
  storage work. Re-run the same scenarios after each change.

**Release checklist**

- [ ] Verify that open editing tabs reload onto journal v2 and keep v2
  compatibility in any rollback build after the announcement pilot ships.
  An older client cannot reopen an upgraded journal.
- [x] Verify the guarded local exact-commit release gate, including the tablet
  matrix, iPad WebKit, hydration, and season-release tests. The gate passed
  before `5da6732b` went live on Pages and the media-health Worker.
- [~] Restore a green GitHub-hosted run with all existing checks. Reduced
  concurrency got the tablet matrix through in 80 seconds, but GitHub reached
  the 30-minute job limit during WebKit before the announcement test could be
  rerun in isolation. [Hosted run](https://github.com/justindepierro/bcoffense/actions/runs/47675065588)
- [ ] Verify save, retry, multi-coach edits, and player refresh in local Chromium
  and iPad WebKit for the first batch. Run the two-account live pilot and verify
  the deployed commit through the guarded release process.

### Shipped and ongoing recovery work

- [x] Stop the system holding a coach's own work for review (2026-12-03).
  Root cause: every successful publish moved the team head to a revision this
  device wrote, but edits queued during the publish kept the old journal base,
  so the next automatic publish saw a "changed" team version and held the work.
  "Resolve review hold" then cleared the flag without moving the base, so the
  same check re-held it immediately (the orange warning never went away).
  - The journal base now advances after each commit and when the head equals the
    revision this device last synced.
  - A hold is released automatically, without coach input, when the team head is
    unchanged since the last sync, or when every pending area already matches
    the team copy. Real divergence still waits for a coach.
  - "Resolve review hold" now rebases onto the current team version and the
    dialog and warning use plain language. Re-checks run quietly once a minute.
- [x] Real divergence (2026-12-03): Review Local Work compares each held area
  with the team's copy ("different" / "same") and offers Keep my changes, Use
  the team's version (staged recovery: safety snapshot first, undo available,
  hold cleared right after), or Download review file. Per-area merge of a
  single area is still a manual download-and-resolve.
- [ ] Decide on `wip/index-card-recovery-pilot` (v2 recovery journal and
  Index Card cloud recovery, currently paused in production): finish or retire
  it, then delete the superseded local recovery branches and the old stash.
- [x] A hold is never an unexplained banner (2026-12-03): the save dock wraps
  its message, names what is waiting in coach language (no raw storage keys),
  and shows a "Review local work" button; the header "Needs attention" chip
  opens a plain explanation with the fix, usable on iPad where tooltips are
  not visible.
- [x] Sync resilience (2026-12-03): after the fast retries are used up,
  publishing keeps retrying quietly every five minutes, wakes immediately when
  the network returns or the app is foregrounded (respecting a server
  cooldown), and the dock's Retry now publishes the automatic way. Conditional
  `If-None-Match` requests were sent without quotes, so the Worker never
  answered 304 and every publish and foreground refresh downloaded the whole
  workspace; the client now quotes the revision.

## Active product work

### Tablet system

- [~] Ship the named tablet shell, scroll-owner, fixed-control, and test-gate
  foundation tracked in [TABLET_SYSTEM_ROADMAP.md](TABLET_SYSTEM_ROADMAP.md).
  Shell/portrait/stack behavior, player navigation, Playbook drawers, and live
  Call Sheet touch editing, and the first shared blocking-layer tranche
  (Signals selector, Constraints, and Playbook Workflow) are complete.
  Wristband, Call Sheet Index Cards, Game Plan, Signals, and Tendencies now
  have verified landscape tablet workbenches. The active follow-through is
  the remaining legacy layer geometry, target exceptions, and secondary-module
  migration; the first keyboard-safe Playbook/Script/Presentation/Call Sheet/
  Game Plan Index-and-Print layer tranche, the remaining Game Plan dialogs,
  the shared nested Reorder dialog, and the first Playbook analytics-report
  layer family, and the deferred Playbook cleanup/identity report family are
  now verified. The
  P0 Player Wristband Reset and Script Period Manager targets are also verified.
  Script secondary editor controls and live Wristband classic/print-setup
  targets are now verified as well.
  Playbook editor, Data Cleanup, and Category Cleanup controls now have
  screen-only tablet targets, including explicit WebKit-native select sizing.
  Dashboard, Installation, Identity, and
  Offense Builder staff-landscape work are now verified; the remaining queue
  is deferred legacy-layer geometry, P2 inline/print target exceptions,
  uncovered secondary surfaces, and the manual physical-device release check.
  Game Plan's native Coverage and Touch Tracker disclosures are also now
  tablet-size compliant. The required release gate includes both the 24-case
  Chromium matrix and a curated Playwright WebKit iPad-emulation smoke.

### Player reliability

- [x] Player Presentation now keeps an already-downloaded canonical diagram visible when a fresh published-file request fails transiently. It never uses that fallback after authentication denial or an unpublished response; focused local browser coverage reproduces manifest-success/file-503 → rendered diagram.
- [x] Make the mobile viewport harness a required release check. The
  fail-closed Chromium gate covers admin, coach, and player at 744x768,
  744x1024, 768x1024, 820x1180, 834x1112, 1024x768, 1366x768, and 1024x1366
  through PR/main CI and guarded deploy paths. A curated, fail-closed
  Playwright WebKit iPad-emulation smoke now runs alongside it; a manual
  physical Safari/iPad installed-PWA release-candidate check remains required
  before treating that emulation as real-device proof.
- [x] Bring verified quiz completions and approved awards into the staff
  notification drawer alongside messages, questions and moderation. Activity
  is read-only history and does not affect unread counts.

### Coaching workflow polish

- [x] Add Data → Cleanup Opposite & Same As for desktop and the phone action
  sheet. The shortcut opened Related Plays in the live coach Playbook.
  [Relationship workflow tests](../../tests/specs/38-play-relations.spec.js)
- [x] Add reviewed batch diagram attachments to Data → Media Cleanup.
  [Media rollout details](MEDIA_CLOUD_CANONICAL_ROADMAP.md#phase-3--automatic-save-retry-and-status)
- [x] Media Cleanup QA: validate file content, readability, dimensions, and
  oversized sources before approval; show a pre-upload summary of ready,
  duplicate, existing, unknown, and blocked files without weakening save guards.
- [x] Media Cleanup QA: add file-review filters for unmatched, conflicting,
  failed, and completed files; offer retry of only recoverable failures and a
  downloadable outcome report.
- [x] Media Cleanup QA: detect visually similar diagrams within a batch separately from
  byte-identical copies, with side-by-side coach review and no automatic
  deletion or replacement.
- [ ] Call Sheet: decide and ship only the print improvements coaches need for
  game week (current page, front/back, combined output, or preview).
- [ ] Script/Game Plan: preserve board/JV context and make Game Plan-sourced
  plays obvious when they enter a practice script.
- [ ] Playbook: add a full/smart-crop control only if real diagrams show labels
  that the automatic crop hides.

### Engineering follow-through

- [x] Track [phone performance and usability](../audits/MOBILE_AUDIT.md#phone-improvements-for-december-2026) in PH-01 through PH-22. Prioritize idle work and first-screen controls.

- [ ] Split `js/script-quiz.js` by rendering/runtime responsibility without
  changing its public delegated actions.
- [ ] Treat only measured mobile breakpoint, save, or render regressions as
  refactor triggers; avoid broad cleanup churn during the season.

## Release guardrails

- Run `node scripts/smoke-check.js` before every app release.
- Run the focused local hydration test after boot/auth/storage changes.
- Run `npm run test:quality` after mobile shell, player-flow, layer, or target
  changes; it includes the Chromium tablet matrix, WebKit iPad-emulation smoke,
  and local hydration coverage.
- Perform the documented physical Safari/iPad installed-PWA check before a
  release that changes shell, safe-area, keyboard, or presentation behavior.
- Keep `index.html` asset versions and `sw.js` `CACHE_NAME` aligned for every
  shipped frontend change.
- Deploy only through `./scripts/deploy-cloudflare.sh` and verify production
  points at the intended commit.
