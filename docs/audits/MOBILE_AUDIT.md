# Mobile Responsiveness Action Checklist

This checklist converts the mobile audit into work items we can execute and verify. Use the item IDs in commits, notes, and follow-up requests.

For current priority and implementation order, use `docs/roadmaps/CONSOLIDATED_ROADMAP.md`.
This file is the detailed mobile verification matrix and historical evidence log.

## Phone improvements for December 2026

Use these IDs in changes and verification notes. Check a box when the behavior passes locally. Record release status separately through the verified deployment commit. Start with measured regressions. Keep existing desktop and tablet workflows, permissions, saved data and offline access intact.

### 1. Idle performance and coach lock

- [x] PH-01 Stop replacing the lock SVG on each render. Verify zero icon mutations over six repeated updates.
- [x] PH-02 Limit unlock cleanup to controls marked by coach lock. Test late controls, tab changes and controls already disabled before locking.
- [x] PH-03 Profile locked mode with a populated script. Limit scans to changed controls only if newly added edits and modal actions remain protected.

### 2. Get the first task on screen

- [x] PH-04 Empty Practice should show time, health when available and a working Open Library action without zero-count clutter.
- [x] PH-05 Compact populated Practice stats. Keep the current and next calls visible in Field mode and distinguish Actions from the lightning shortcut.
- [x] PH-06 Call Sheet should show a category at 360 × 640. Group setup, templates and sources while preserving Front, Back, Personnel, undo and Finalize access.
- [x] PH-07 Jump to a category and return to the same place after editing. Verify both sheet sides and index cards.
- [x] PH-08 Fit two complete short play cards at 360 × 640. Keep one results count and full-width action rows with 44 px touch targets. Test long calls.
- [x] PH-09 Keep search and filters accessible. Test opening a play by name and returning to the same query, page and scroll position without interfering with selection.

### 3. Consistent phone interactions

- [x] PH-10 Check Back, Close, backdrop, focus return and scroll restoration in nested sheets.
- [x] PH-11 Standardize search clearing and keyboard dismissal after selection. Verify the keyboard never hides the next action.
- [x] PH-12 Label duplicate or ambiguous shortcuts, make selection clear beyond color, explain unavailable actions and keep notifications clear of navigation.

### 4. Coach tools

- [x] PH-13 Home should have one opponent picker. Move archive and duplicate into week actions and prioritize pending work and current practice.
- [x] PH-14 Shorten the empty Game Plan summary, link opponent selection and keep search, category navigation and assignment within reach.
- [x] PH-15 Put signal selection and recording before the collapsible report. Move keyboard help and paused optimization off the main phone screen.
- [x] PH-16 Use touch guidance for Wristband, clarify the selected cell, simplify format selection and consolidate duplicate library controls.

### 5. Player clarity

- [x] PH-17 Hide presentation and filters for an unpublished playbook. Keep Clear Filters for zero matches. Rename Present Showing to View Plays where accurate.
- [x] PH-18 Prioritize today's assignments. Distinguish loading, failed, unpublished, due and complete states. Offer refresh only when it checks for updates.
- [x] PH-19 Show one empty Signals message. Verify published clips, practice, homework and quiz access with player and coach accounts.

### 6. Measured loading improvements

- [x] PH-20 Measure sign-in to usable practice on cold and warm starts. Compare requests, transferred bytes and decoded sizes by role before deferring staff resources.
- [x] PH-21 Benchmark 300 and 900 plays. Batch Game Plan rows if needed. Preserve bulk selection, search, counts and keyboard navigation across all matches.
- [x] PH-22 Check repeated tab visits and offscreen diagram loading. Avoid redundant work while keeping edits, role changes, media permissions and offline copies current.

### 7. Recovery on phones

- [x] PH-23 Put Review options on a separate line and keep the sync status clear of recovery controls. Show counts before and after, mark lower totals in words and list every changed field.

### 8. Playbook cards, Practice editing and navigation

- [x] PH-24 Keep the five common coach actions together at 320–440 px. Give each an icon, label and at least 44 px of touch area. Allow two rows when Readiness adds a sixth action.
- [x] PH-25 Open Edit Sheet at the current call, make selection, movement and discussion independently tappable and keep the current call through a move. Restore the saved view when leaving editing.
- [x] PH-26 Align phone navigation icons and labels over an opaque background. Keep the full Bulletin Board accessible name.

### 9. Play Editor, Call Sheet navigation and Game Plan

- [x] PH-27 Jump directly to the sections in the current portrait Play Editor. Expand a collapsed section without changing unsaved fields or opening the keyboard.
- [x] PH-28 Step through Front and Back situations from the sticky phone picker. Wrap in both directions and let manual scrolling change the starting point. Keep the existing picker for Index Cards.
- [x] PH-29 Put assigned Game Plan play commands in a labeled Actions menu. Keep discussion, flags and personnel directly accessible.

### 10. iPad Playbook

- [x] PH-30 Keep the result count and type filters clear of the first row of coach cards. Preserve the selected card outline and filter taps through rotation.

### Verification log

#### PH-30 • iPad coach Playbook • SW v2213

WebKit reproduced the overlap before the fix. The results area shrank to 24 px while its buttons needed 44 px. The new test covers a full page, a search showing four of 161 plays, type filtering, selection and rotation. Nine applicable iPad checks passed. Additional emulated widths from 768 to 1366 px showed no horizontal page overflow. The change uses CSS only. Physical iPads remain unverified.

#### PH-27 through PH-29 • SW v2209

The 360 × 640 test fixture placed Player Responsibilities over 4,000 pixels down the form. The picker jumps there, then to Tags and Core, while preserving edits to the play name and a responsibility. Situation tests cover navigation after adding a blank row and wrapping from the final card on a 440 × 956 screen. Game Plan tests check 44 px targets, menu focus return and the wristband flag at narrow phone widths. The checks use local data and emulated browsers.

#### PH-24 through PH-26 • SW v2208

The phone workspace tests use a coach with five Playbook actions at 320, 360, 390 and 440 px. The Practice fixture repeats two calls across eight rows, selects from the edge of a label, moves the second call up and verifies the current call and Field view. The original checkbox measured 16 × 16 px, Move measured 22 × 44 px and Discussion measured 26 × 16 px. Each touch area now measures at least 44 × 44 px. This is browser emulation.

#### PH-23 • SW v2207

Tested recovery with synthetic data on Chromium and iPhone WebKit at 320 × 568, 360 × 640, 640 × 360 and 440 × 956. A queued sync status previously covered Cancel. Both footer actions now have 44 px targets and pass hit testing. The comparison shows 177 → 181 playbook plays and 278 → 170 call sheet plays. Cancel keeps the 177 local plays. The desktop flow also covers restore, undo and keyboard focus.

PH-09 follow-up. Chromium occasionally centered the play title before dispatching a simulated tap. The trace showed a 46 px change before touchstart and an exact return to the position at touchstart. The test now taps the visible title directly and retains the original scroll tolerance.

#### Sync, recovery and practice performance • SW v2206

- Desktop Chromium, phone WebKit and landscape iPad WebKit reproduced the
  177-play starting point in a fixture. A second coach added four plays as
  the first saved a Call Sheet change. The retry included all 181 plays and
  kept the edit. This exercises a known revision conflict. It does not
  establish why the original phone stayed at 177.
- Device recovery tests interrupt the playbook write after commit and before
  journal handoff. Unnamed Script and Wristband recovery requires explicit
  review and keeps one copy per editor, account and workspace on the device.
- The isolated recovery drill copied a frozen SQLite database and 11 objects,
  checked the restored workspace, release and media, and rejected damaged
  diagram bytes. One local run took about 11 ms. No writes occurred after
  the snapshot. Production recovery time and potential data loss remain
  unmeasured.
- With 500 plays and 25 synthetic practices of 96 rows each, ten renders
  averaged 1,754 ms before and 234 ms after at 390 × 844. At 1280 × 800
  the mean fell from 1,709 ms to 236 ms. These timings cover rendering
  only. The desktop audit still flagged 31 small tap targets.

For the physical pilot, use a test workspace and two accounts. Verify the
four new plays by name and check the local Call Sheet edit after reconnect,
Safari suspension, an installed app update and a cold reopen. Cancel any
whole-workspace restore that would remove wanted edits. Confirm the player
can sign in, open practice, load diagrams, complete a quiz, refresh, sign out
and sign back in. Record the device, build and any discrepancies here.

#### PH-21 and PH-22 • SW v2205

Local phone emulation, synthetic calls, one browser worker. Median of seven Game Plan renders including layout, measured in milliseconds before and after batching.

| Browser | 300 before | 300 after | 900 before | 900 after |
|---|---:|---:|---:|---:|
| WebKit iPhone | 29 | 9 | 70 | 10 |
| Chromium narrow | 20.8 | 8.8 | 48.4 | 10.1 |

- The initial 900-play list went from 6,300 descendants to 336. Scrolling or focusing the last row adds another 48. End deliberately loads through the final match. These are initial render timings, excluding the cost of scrolling through all matches.
- `gameplan-large-library.spec.js` checked search, keyboard navigation, focus after redraw, counts, bulk selection and the destination picker for all 450 matches with 48 initially displayed.
- `74-desktop-player-workspace.spec.js` measured 100 cached canvas calls on the first return to a 50-card page before the change and 2–4 per return afterward at 360 × 640. Both engines passed three repeat runs. A distant card skipped the initial file request and rendered on scroll. Tests covered cached offline display, withdrawal, denied access and a delayed response across a role change.
- Focused runs passed 24 phone checks and 28 desktop and tablet checks. These local measurements do not include physical devices or a fresh live-account pilot.
- First-load and recovery checks passed 55 cases on desktop Chromium and iPhone WebKit. The Chromium-only service worker case skipped on WebKit. A persistent workspace warning previously covered Keep page open. The warning now hides behind a new dialog and returns on cancel. The test confirms unsaved edits remain intact.

#### PH-20 loading baseline • SW v2204

Local mobile Chromium (Pixel 5 emulation), synthetic 181-play team and one 20-call practice. Three fresh contexts per role, each followed by logout and sign-in in a new tab with the same cache. Loopback server with gzip and a private 10-minute cache for JS, CSS and SVG. Service workers disabled. These measurements exclude physical phone, real network and production authentication costs.

Medians below measure from form submit to the first call rendered in player Swipe View or staff Field mode, opening Practice programmatically. Request and byte totals cover same-origin navigation through that frame, including the initial sign-in page. Network counts use nonzero Resource Timing transfer size. Sizes are decimal kB.

| Role | Cache | ms | Requests | Network | Transferred kB | Decoded kB | Transferred after submit kB |
|---|---|---:|---:|---:|---:|---:|---:|
| Player | Cold | 399 | 168 | 168 | 2199 | 7657 | 27 |
| Player | Warm | 400 | 168 | 13 | 415 | 7657 | 27 |
| Coach | Cold | 423 | 178 | 178 | 2360 | 8391 | 188 |
| Coach | Warm | 479 | 178 | 7 | 418 | 8391 | 30 |
| Admin | Cold | 432 | 178 | 178 | 2360 | 8391 | 188 |
| Admin | Warm | 480 | 178 | 7 | 418 | 8391 | 30 |

The cache reduced transferred bytes while staff submit-to-call time increased by 48–56 ms. Profile local hydration and practice rendering before deferring more staff assets. No resource scheduling changed.

#### Phone verification notes

- PH-19 • SW v2204 • Signals omits empty groups and shows one message when no published components remain. Withdrawing the last clip closed the open video. Eighteen local phone checks passed in WebKit and Chromium covering clip playback, coach recording and upload controls, practice, homework permissions and submission, and quiz access. Four desktop Signals and recovery checks passed. The initial empty state omitted the iPad counts. Restoring the shared header preserved all three metrics in one row in the WebKit landscape test. Physical phones remain unverified.
- Device sync • SW v2204 • Eighteen local interruption checks passed across both phone engines. An untouched 177-play workspace resumed to 181 and later updated to 182. A changed play, partial restore, completed write without final metadata, different account, changed server revision, or missing retry record required review. A play edited during retry survived. These tests simulate a stopped update and do not establish the cause on a particular device.

- PH-18 • SW v2201 • Player Home puts unfinished work due later today first, then overdue work, future deadlines and undated work. Local time determines today. More homework omits the featured item. Practice and homework distinguish pending checks, unavailable data, confirmed empty results and completed homework. Swipe View requires a practice. Home hides update buttons offline.
- Six phone checks, nine additional phone and iPad checks and nine desktop checks passed. Coverage included slow responses, a failed practice check and retry, private assignment submission, practice-only recording, release withdrawal, offline controls and keyboard focus. Physical phones remain unverified.
- Local Chromium at 320 × 568 with two assignments, two runs per version and 21 timed Home renders per run. Median render plus layout was 1.0–1.3 ms on v2200 and 0.9–1.3 ms on v2201. Each startup made one release request and one homework request.
- The local test server sends no-store for all scripts, so the deferred assignments script was unavailable offline there. A second local run allowing JavaScript caching served both changed scripts offline after loading them. Homework and session API requests stayed network-only in both runs.

- PH-17 • SW v2200 • Players and managed coaches see one explanation and a practice or Home action when no plays are visible. Search and filters return when plays are shared. Zero matches keeps Clear Filters available. View Plays opens the filtered list and disappears at zero results.
- Twenty targeted phone, iPad and desktop checks passed, including an empty list, hidden-only plays, search recovery, filtered presentation, touch targets and focus after retrying diagrams. The changed stylesheet and renderer loaded offline while the session endpoint stayed network-only. Physical phones remain unverified.
- Local 390 × 844 Chromium, two runs per version, 11 timed renders per run. Median render plus layout for 300 plays was 25.6–26.7 ms on v2199 and 26.4–26.6 ms on v2200. Empty renders measured 1.5–1.9 ms and 2.1 ms respectively.

- PH-16 • SW v2199 • Wristband shows all three format choices at 320 × 568. Builder and Library share one switcher. Empty-card actions sit above the rows. Adding from Library reveals the new cell and preserves search. The editor keeps Apply and Cancel in reach, and batch selection marks checked rows.
- The v2198 gate blocked a spare toolbar row on player iPads. The shared stylesheet now hides the Wristband heading by default. All eight player iPad header tests and ten phone Wristband cases passed on v2199.
- Local checks passed 67 phone cases across Chromium and WebKit and 33 desktop Wristband cases. The phone print test now checks that adding another card to the print set retains the current preview until the preview selector changes. All six changed scripts and styles loaded offline. The session endpoint remained network-only. Physical phones remain unverified.
- Local 360 × 640 Chromium with 300 plays, two runs per version and 11 timed additions per run. Single Add rendered the library once instead of twice. Median add plus layout stayed near 15 ms (v2197 14.8–15.1 ms, v2198 14.9–15.0 ms). The bulk test also verified one library render.

- PH-13 through PH-15 • SW v2197 • Coach Home puts pending inbox items and the current practice first on narrow phones. The opponent selector stays in the week panel. Week actions expands to show duplicate, archive and archive history. Publishing coaches retain practice status and the shortcut. Archive views omit the live practice.
- On portrait phones, Game Plan links to the Home picker, shows a play above navigation at 360 × 640, and offers Add for checked calls. Category jumps now scroll the page when the board has no internal scroll range. The pinned search shortcut goes back to the same filtered library. Closed filters skip building dropdown options.
- Signals starts with the report collapsed. Coaches can choose a component and record or upload using the same review flow. The phone tests verified the camera input, invalid file rejection, review of a synthetic 1.5-second clip, cancellation and focus return. Actual camera capture and browser camera preferences require device verification.
- Local checks passed 51 narrow Chromium and WebKit phone cases. The three skipped bulk-action runs were covered on the designated iPhone profile (all three passed). Ten desktop cases passed, including advanced filters, stale board protection, week actions and clip review. All ten changed scripts and styles loaded offline and the session endpoint stayed network-only.
- Local 360 × 640 Chromium, 300 plays and 48 practice calls, two runs per version. Median tab switch plus layout times for v2196 and v2197 were 10.9–11.3 ms and 10.5 ms for Home, 62.9–64.4 ms and 60.8–62.6 ms for Game Plan, and 33.1–34.1 ms and 30.8–31.8 ms for Signals. Treat small differences as noise. Game Plan still merits the larger PH-21 benchmark.

- PH-10 to PH-12 • SW v2196 • Practice Actions has a native backdrop button after WebKit missed taps outside the sheet. Tested in-app Back, Close, backdrop, nested Print and Filters, trigger focus and page-two scroll restoration. Browser history is unchanged.
- Enter dismisses search on phones and keeps the query. Escape clears a populated play search first. Covered Playbook, Practice, Wristband, Game Plan, the Call Sheet picker and its Game Plan drawer. The picker and drawer no longer request the keyboard on phone entry. Checked selection with search focused, plus simulated keyboard space in the editor. Physical keyboards and system gestures still need device verification.
- The workspace row labels Tools. Selected play cards show a check and expose pressed state. Practice prompts coaches to select plays before adding a selection. Long warnings scroll above navigation with 44 px controls. The local phone suite passed 51 cases with one browser-specific skip. All 11 changed styles and scripts loaded offline and the session endpoint stayed network-only.
- Two local 360 × 640 Chromium runs per version with 300 plays and 48 script calls measured median tab switch and layout time. Playbook went from 9.4–10.4 ms to 9.2–9.4 ms, Practice from 12.2–12.4 ms to 11.9–12.1 ms and Call Sheet from 10.1–10.5 ms to 9.3–9.8 ms. No idle lock updates in the 1.2 second samples. These small differences are within typical run variation.

- PH-07 and PH-09 • SW v2195 • Staff portrait phones keep the situation picker or Playbook controls at the top while scrolling. Tapping the call title presents it. Tapping the card body still selects it. Changed filters and new queries return to page one. Closing unchanged filters or the presenter preserves position.
- The 360 × 640 phone tests cover edits on both sheet pages, 30 situations per Index Card side, a second card, 140 plays, a page-two presentation and changes to a search and formation filter. The focused Chromium and WebKit run passed 37 tests with one Chromium-only case skipped in WebKit. All nine changed scripts and styles loaded offline. The session endpoint remained network-only.
- Repeated the v2194 timing procedure below against v2195. Playbook medians were 8.8–9.4 ms before and 9.0 ms after. Call Sheet medians were 8.8–9.3 ms before and 8.9–9.1 ms after. These are local emulation results.

- PH-03, PH-05, PH-06, PH-08 • SW v2194 • Compared the previous release with the phone layout in local Chromium at 360 × 640 using 300 synthetic plays and a 48-play practice. Each version ran twice, alternating order, with 11 timed switches per tab after warm-up. Median synchronous tab switch through layout, in milliseconds, before → after
  - Playbook 9.9–10.0 → 9.7–10.0
  - Practice 12.6–12.9 → 12.1–12.5
  - Call Sheet 10.0–10.7 → 9.8–10.3
  - No lock refreshes during 1.2 seconds idle in each run. Keep the active lock scan on content changes to protect new edits, including modal controls. These samples exclude asynchronous work and network time.
- At 360 × 640 the first Call Sheet category and two complete short Playbook cards fit above navigation. Long calls wrap. Setup & Sources contains templates, Auto-Populate and Finalize. The existing admin Field controls preview the next playable call without extending permissions.
- Run `cd tests && BCOFFENSE_E2E_LOCAL=1 npm exec -- playwright test phone-workspaces mobile-coach-idle 28-playbook-phone-workflow --project=phone-narrow --project=webkit-iphone`. Offline Chromium returned all seven updated JS and CSS assets from v2194. The session endpoint remained network-only.

- PH-01–04 • SW v2193 • Local Chromium, 360 × 640, 300 synthetic plays, service worker blocked. Playbook main-thread task time over three idle seconds fell from 1,629 ms to 11 ms in one before/after comparison. This measures idle work only. Repeat under comparable load before drawing device or battery conclusions.
- Run `cd tests && BCOFFENSE_E2E_LOCAL=1 npm exec -- playwright test mobile-coach-idle --project=phone-narrow --project=iphone --project=webkit-iphone` for the lock and Practice checks.
- For each pass, compare the relevant interaction with the previous version on the same device and dataset. Investigate slower results before shipping. Keep authorization on the server. Use synthetic fixtures and exclude credentials, team data and signed media links from evidence.
- Release checks follow [the roadmap](../roadmaps/CONSOLIDATED_ROADMAP.md#release-guardrails). Record real-device and offline findings separately from emulation.

---

## Status Legend

- `[ ]` Not started
- `[~]` In progress or partially complete
- `[x]` Complete in current working tree
- `[!]` Blocked by an external tool, credential, or unrelated repo contract

## Working Rules

- Prefer one shared shell contract over page-specific breakpoint patches.
- Preserve existing player portal behavior unless the item explicitly changes it.
- For phone staff workflows, design for sideline use rather than compressing the desktop editor.
- Every completed item needs at least one static check, smoke-check assertion, or viewport/browser verification.
- When full smoke remains red for unrelated contracts, record the local verification separately.
- Use `./scripts/static-ui-audit.sh` for safe static scans before reaching for browser automation. It is bash + `rg` only, exits quickly, and does not start Node, Playwright, a server, or a watcher. Strict findings fail by default; review findings are intentionally broad inspection leads. Add `--warn-only` while triaging noisy output.

---

## Next Heavy Hitters

_All original heavy hitters are complete._ Current mobile follow-up work is
tracked in `docs/roadmaps/CONSOLIDATED_ROADMAP.md` under "Player Mobile Follow-Through".

---

## Attached Comprehensive Audit Mapping

The attached implementation brief is now mapped into this checklist as:

- Already covered or partially covered:
  - Responsive device contract: `M-010`, `M-023`.
  - Scroll ownership: `M-011`.
  - Shared layer/body lock: `M-012`.
  - Touch targets/accessibility baseline: `M-013`, `M-015`, `M-051`.
  - Practice Script phone run mode: `M-030`, `M-031`.
  - Player read-only script portal: `M-031A`.
  - Call Sheet phone cards: `M-032`.
  - Wristband phone editor: `M-033`.
  - Playbook phone sheets: `M-034`.
  - Defensive tendencies mobile layout: `M-035`.
  - Game Plan mobile hierarchy: `M-036`.
  - Dashboard role layouts: `M-037`.
  - Viewport harness: `M-050`, `M-051`.
- Added from the attached brief:
  - `M-041` true iPad presentation / PWA / fullscreen fallback.
  - `M-042` presentation setup, projector clean view, Wake Lock, and optional telestrator.
  - `M-052` expanded role/page/mobile regression matrix.

---

## Phase 0 - Baseline From First Pass

### M-001 - Shell chrome measurement

- Status: `[x]`
- Priority: P0
- Files: `js/app-shell.js`
- Work:
  - Added measured `headerHeight`, `tabsHeight`, and `coachDockHeight` to mobile shell state.
  - Added `ResizeObserver` for `.app-header`, `.tabs`, and `#mobileCoachDock`.
  - Added measured sync so CSS vars update when auth role, labels, or dock height changes without a viewport resize.
- Acceptance:
  - `--app-header-height`, `--app-tabs-height`, and `--coach-dock-height` update after role/navigation chrome changes.
  - Shell state cache includes measured chrome heights.
- Verification:
  - `node --check js/app-shell.js`
  - `node scripts/smoke-check.js` reaches `syntax ok` and `cache busters ok`.

### M-002 - Login short-screen and keyboard behavior

- Status: `[x]`
- Priority: P0
- Files: `js/auth.js`, `css/components.css`
- Work:
  - Added keyboard-open tracking on the login overlay.
  - Added focused login field `scrollIntoView({ block: "center" })` after focus, error expansion, and visual viewport changes.
  - Added `body.is-short-screen` and `.auth-login-overlay.is-keyboard-open` CSS rules.
  - Short/keyboard screens now hide the hero, start-align the card, and reduce vertical decoration.
- Acceptance:
  - Login card does not center itself above the reachable viewport on short landscape screens.
  - Focused username/password remains visible after keyboard resize and after failed-login error text.
- Verification:
  - `node --check js/auth.js`
  - CSS brace check for `css/components.css`
  - Needs device/browser visual QA.

### M-003 - Player phone header touch targets

- Status: `[x]`
- Priority: P1
- Files: `css/responsive.css`
- Work:
  - Restored player phone `.header-action-btn` to `44px` width, min-width, and height.
  - Raised player phone auth badge hit height to `44px`.
- Acceptance:
  - No standalone player header action is below `44x44` CSS pixels on phone.
- Verification:
  - Static smoke-check assertion added.
  - Needs viewport screenshot at 320px and 390px.

### M-004 - Auth session syntax/expiry repair

- Status: `[x]`
- Priority: P0
- Files: `js/auth.js`
- Work:
  - Closed the expired-session branch in `loadStoredAuthUser()`.
  - Expired stored sessions now clear and return `null`.
- Acceptance:
  - `js/auth.js` parses cleanly.
  - Expired non-local stored sessions do not fall through into nested runtime declarations.
- Verification:
  - `node --check js/auth.js`
  - Full smoke now reaches all contract checks instead of failing on auth syntax.

### M-005 - Regression guards and cache bump

- Status: `[x]`
- Priority: P1
- Files: `scripts/smoke-check.js`, `index.html`, `sw.js`
- Work:
  - Added static smoke assertions for shell observers, keyboard-aware login, and `44px` player header controls.
  - Bumped app asset query strings and service worker cache to `v714`.
- Acceptance:
  - Future edits cannot silently remove these first-pass mobile fixes.
  - Updated PWA cache serves changed CSS/JS.
- Verification:
  - `cache busters ok (v714)`
  - HTTP check on `http://127.0.0.1:5177/index.html`

---

### M-006 - Editor form-field sanitizer regression

- Status: `[x]`
- Priority: P0
- Files: `js/dom-helpers.js`
- Work:
  - `sanitizeHTML()` listed `input`, `select`, and `textarea` in `DANGEROUS_TAGS`, so every panel rendered through `setInnerHTML()` lost its form controls (Play editor, readiness panel, etc.). Symptom: new/edit play fields disappeared and could not be typed in.
  - Removed those three tags from the strip list — they are not script-execution vectors. `script`, `style`, `iframe`, `object`, `embed`, `link`, `base`, `meta`, `form`, `on*` handlers, and `javascript:` URLs stay blocked.
- Acceptance:
  - Play editor renders all `#pe-*` inputs/selects/textareas and accepts typing.
  - No new XSS surface: scripts/styles/frames and event-handler attributes remain stripped.
- Verification:
  - `node --check js/dom-helpers.js`
  - Headless check: new-play editor renders fields and `#pe-play` accepts typed input.

---

### M-007 - Sticky toolbars float/overlap the global chrome

- Status: `[x]`
- Priority: P0
- Files: `css/script.css`, `css/dashboard.css`
- Work:
  - Module sub-toolbars used hardcoded sticky offsets (`.play-list` `top: 78px`, `.script-toolbar` `top: 110px`, `.dash-opponent-bar` `top: 78px`) that did not match the measured `--app-header-height` + `--app-tabs-height`. On phones/tablets these bars tucked under or floated detached from the pinned tab bar.
  - Switched all three to the canonical `calc(var(--app-header-height, 52px) + var(--app-tabs-height, 44px) + 8px)` pattern already used by wristband, gameplan, and the player sticky bar. Also tied the `.play-list` rail height to the same measured chrome.
- Acceptance:
  - Sticky module toolbars pin flush beneath the header + tab bar on all viewports — no gap, no overlap.
- Verification:
  - Sticky-top audit: only `.app-header` (top:0) and panel-internal `thead`/headers remain on fixed offsets; all viewport-pinned chrome derives from measured vars.

---

- Files: `js/app-shell.js`, `css/responsive.css`, page CSS as needed
- Work:
  - `[x]` Define canonical classes/data states:
    - `shell-phone`: usable width <= 560
    - `shell-compact`: usable width <= 768
    - `shell-tablet`: usable width <= 1024 or touch-tablet heuristic
    - `shell-short`: visual viewport height <= 620
    - orientation as a secondary modifier
  - `[x]` Expose state as both classes and `body.dataset` values.
  - `[x]` Keep compatibility aliases until page CSS is migrated.
  - `[x]` On mobile with no stored playbook, open the navigable app shell instead of stranding users on the upload/setup screen.
  - `[x]` Add canonical display-mode state:
    - `data-display-mode="browser|standalone|fullscreen|minimal-ui|window-controls-overlay"`
    - `data-device="phone|tablet|desktop"`
    - `data-orientation="portrait|landscape"`
    - `data-presentation="true|false"`
    - `data-fullscreen-api="true|false"`
    - `data-ipados="true|false"`
  - `[~]` Audit current `is-mobile-screen`, `is-phone-screen`, `is-compact-screen`, and `is-short-screen` usage.
  - `[ ]` Migrate page CSS to canonical shell classes in focused page batches.
- Acceptance:
  - One function owns responsive classification.
  - Page CSS targets shell classes instead of recreating device logic where possible.
  - Split-screen tablet, landscape phone, and DevTools simulation produce predictable states.
- Verification:
  - Static checks for canonical class generation.
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=320x568,390x844,568x320,820x1180 --warn-only --no-screenshots`
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=320x568,390x844,568x320 --warn-only`

### M-011 - Explicit scroll ownership model

- Status: `[x]`
- Priority: P0
- Files: `css/responsive.css`, `css/script.css`, `css/components.css`, `css/callsheet.css`, `css/wristband.css`, `js/app-shell.js`
- Work:
  - `[x]` Expose active scroll ownership on `body.dataset.scrollOwner`.
  - `[x]` Set mobile shells to document/body vertical scroll and desktop shells to panel/workbench scroll.
  - `[x]` Add viewport harness assertion that phone roles report `scrollOwner="document"`.
  - `[x]` Define scroll ownership per shell mode:
    - Phone normal pages: document/body owns vertical scroll.
    - Desktop workbench pages: panel/workbench owns scroll.
    - Blocking modal/drawer: layer owns scroll; body locked (`scrollOwner="layer"`).
    - Tables: horizontal scroll only inside approved wrappers.
  - `[x]` Add shell classes or attributes for active scroll mode.
    - `app-shell.js` yields `scrollOwner` to `"layer"` while `body.app-layer-locked` is set.
    - `dom-helpers.js` `lockBodyForLayer()`/`unlockBodyForLayer()` set and restore `scrollOwner`.
  - `[x]` Remove competing page/body/internal scroll rules where they fight.
    - `#mainApp` and panels are `overflow: visible` on phone; document owns vertical scroll.
    - Browser scroll-ancestry probe confirms a single vertical owner per phone tab (Playbook, Script, Wristband, Call Sheet, Tendencies, Game Plan, Dashboard); no panel-level container competes with document scroll.
- Acceptance:
  - No page has two vertical scroll owners in the same mode.
  - Bottom content is not hidden behind player nav or coach dock.
  - Orientation change does not strand content out of reach.
- Verification:
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=320x568,390x844,568x320,820x1180 --warn-only --no-screenshots` (12/12 OK).
  - `node scripts/smoke-check.js` adds `checkScrollOwnershipContract` → `scroll ownership contract ok`.
  - Targeted Script phone probe verified `scrollOwner="document"` at 390x844.
  - `mobile-viewport-check.mjs` now runs a per-tab scroll-ancestry probe on phone roles (`probeTabsScrollOwnership`) that flags any tab where the document scrolls while an unapproved panel-level container also owns vertical scroll (`scrollConflict` gate). Full matrix reports zero conflicts across Playbook, Script, Wristband, Call Sheet, Tendencies, Game Plan, and Dashboard.

### M-012 - Shared layer/body lock utility

- Status: `[x]`
- Priority: P0
- Files: `js/dom-helpers.js` or new shared file, `js/app-events.js`, modal/drawer callers, `css/components.css`
- Work:
  - `[x]` Create `openLayer()` / `closeLayer()` utility.
  - `[x]` Save body scroll Y and restore it on close.
  - `[x]` Apply a body lock class.
  - `[x]` Trap focus and return focus.
  - `[x]` Prevent background `touchmove`.
  - `[x]` Account for safe-area padding.
  - `[x]` Enforce one active blocking layer at a time.
  - `[x]` Move Play Presentation overlay onto shared body lock.
  - `[x]` Migrate Playbook, Call Sheet, Wristband, Script tools, command palette, and custom modal callers.
    - `[x]` Call Sheet display panel (`#csDisplayPanel`).
    - `[x]` Call Sheet game plan drawer (`#gpDrawer`).
    - `[x]` Wristband cell popup (`#cellPopupOverlay`).
    - `[x]` Script tools drawer (`#scriptToolsDrawer`).
    - `[x]` Command palette (`#commandPaletteOverlay`).
    - `[x]` Help panel (`#helpOverlay`).
    - `[x]` Call Sheet sort modal (`#csSortOverlay`) and layout modal (`#csLayoutOverlay`).
    - `[x]` Call Sheet print modal, Game Plan print modal, and Print Studio (`#printStudioOverlay`).
- Acceptance:
  - Opening a blocking layer prevents background scroll.
  - Closing restores scroll and focus.
  - Layer footer/header respect safe areas.
- Verification:
  - Static smoke checks for API existence, body lock class, touch suppression, safe-area class, and presentation overlay hook.
  - Headless body-lock probe: display panel, game plan drawer, script tools drawer, and command palette each add `app-layer-locked` on open and clear it on close with no page errors.
  - Browser checks for login, command palette, call sheet drawer, wristband popup, script tools drawer.

### M-013 - Mobile touch-target guardrail

- Status: `[~]`
- Priority: P1
- Files: `css/responsive.css`, page CSS, `scripts/smoke-check.js`
- Work:
  - `[x]` Standardize primary standalone mobile controls at `44x44`.
  - `[x]` Expand shared quick-tool, help-close, header, and mobile `.btn-xs` hit areas.
  - `[x]` Add runtime assertion for visible phone controls through `scripts/mobile-viewport-check.mjs`.
  - `[ ]` Expand page-specific exceptions/fixes after full all-role/all-viewport run.
- Acceptance:
  - Standalone buttons/icons are at least `44x44` on phone.
  - Inline text links are documented exceptions.
- Verification:
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=320x568,390x844,568x320,820x1180 --warn-only --no-screenshots`
  - Quick pass is clean for Admin, Coach, and Player at 320x568, 390x844, 568x320, and 820x1180.

### M-014 - Development horizontal overflow detector

- Status: `[x]`
- Priority: P1
- Files: `js/app-shell.js` or `js/dom-helpers.js`, `scripts/smoke-check.js`
- Work:
  - `[x]` Add dev-only helper to scan visible elements whose rect exceeds viewport by more than 1px.
  - `[x]` Exclude approved wrappers such as table scrollers and intentionally scrollable rails.
  - `[x]` Run after shell sync when `localStorage.bcMobileOverflowTrace = "1"` or `window.BC_MOBILE_OVERFLOW_TRACE = true`.
- Acceptance:
  - `window.bcDebugMobileOverflow()` reports actionable selectors.
  - No false positives for approved horizontal-scroll wrappers.
- Verification:
  - Static smoke assertion for helper and approved exclusion list.
  - Manual debug command: `bcDebugMobileOverflow()`.

### M-015 - Reduced motion and safe-area pass

- Status: `[~]`
- Priority: P1
- Files: `css/components.css`, `css/responsive.css`, page CSS
- Work:
  - `[x]` Disable login, drawer, pulse, and active-tab animations under `prefers-reduced-motion: reduce`.
  - `[x]` Add smoke coverage for the global reduced-motion guardrail.
  - `[ ]` Extend safe-area padding to full-screen drawers, modal footers, coach dock, and landscape presentation controls.
    - `[x]` Shared custom modals now open through `openLayer()` so mobile body lock, focus containment, and scroll-owner restore are consistent. Modal action footers use safe-area-aware sticky padding, and the viewport harness probes both a real custom modal and the Playbook phone action sheet for lock/safe-area/restore behavior.
- Acceptance:
  - Reduced-motion users do not get nonessential motion.
  - Close buttons and action footers are reachable around notches/home indicators.
- Verification:
  - `node scripts/smoke-check.js` checks the global reduced-motion guardrail.
  - Safe-area work still needs manual or browser screenshots on notched phone profiles.

---

## Phase 2 - Auth And Role-Specific Mobile Products

### M-020 - Mobile capability matrix

- Status: `[x]`
- Priority: P1
- Files: `docs/audits/MOBILE_AUDIT.md`, `scripts/smoke-check.js`
- Work:
  - `[x]` Define which capabilities belong to each mobile role:
    - Player phone: consume, navigate, study.
    - Coach phone: run practice, reorder lightly, score reps, add quick notes, publish.
    - Admin phone: emergency settings/account tasks.
    - Tablet staff: near-full editing.
  - `[x]` Audit all mobile-hidden controls against this matrix.
- Acceptance:
  - `[x]` Every hidden phone capability is either intentionally unavailable or has a mobile replacement.
  - `[x]` Staff phone is not just desktop with controls hidden.
- Verification:
  - `[x]` Matrix committed below.
  - `[x]` Smoke check (`checkMobileCapabilityMatrix`) asserts the critical phone controls promised by the matrix exist.

#### Two independent hiding axes

The audit found two distinct mechanisms, and the matrix rules them separately:

- **Role hiding (device-independent):** `data-auth-player-hide`, `data-auth-admin-only`,
  `data-auth-edit-only`, and `AUTH_ROLE_TABS` hide controls by role on _every_ screen
  size, not just phones. These are **not** "hidden solely because width is small" — a
  player never sees staff tools on desktop either. Ruling for all of these is
  **intentionally unavailable** (read-only / role-scoped product), so they are out of
  scope for the "no critical action hidden at small width" concern.
- **Width / run-mode hiding (phone-only, staff):** `body.is-mobile-screen`,
  `body.is-phone-screen.is-staff-mobile-shell`, and the `mobile-script-editing` run-mode
  class hide controls based on viewport. This is the axis the "staff phone is not just
  desktop with controls hidden" criterion governs.

#### Role capability sets (phone)

| Role         | Phone capabilities (in scope)                                                                                                                     | Out of scope on phone (use tablet/desktop)                                                          |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------- |
| Player       | Consume, navigate, study: dashboard home card, read-only playbook + Situations/Touches reports, published-script run view, landscape presentation | All editing, analytics management, wristband/call sheet/tendencies/identity/offense-builder editing |
| Coach        | Run practice: current call, prev/next, jump period, score reps (1–5), quick rep log, present, light edit via Edit Sheet, publish/lock             | Bulk script building, timeline reorder, deep playbook data management                               |
| Admin        | Coach set + emergency account/settings access (Import/Export tab)                                                                                 | Bulk building (same as coach)                                                                       |
| Staff tablet | Near-full editing (two-pane Script restored, full toolbars)                                                                                       | —                                                                                                   |

#### Ruling matrix (phone-only hiding)

| Surface hidden on staff phone                                                | Mechanism                                       | Replacement on phone                                                                                                                                        | Ruling                   |
| ---------------------------------------------------------------------------- | ----------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------ |
| Header secondary actions (Search, Print, Vision, Import/Export)              | CSS `.header-action-secondary { display:none }` | `.header-overflow` (`⋯`) menu (`#headerOverflowAccount`, Log Out, dupes)                                                                                    | Replaced                 |
| Save-status indicator                                                        | CSS `.save-status { display:none }`             | Autosave still runs; status is non-critical                                                                                                                 | Intentional              |
| Script header panel (title/date/workbench)                                   | Run-mode `display:none !important`              | `#mobileScriptCoachNow` card (title/date/current call)                                                                                                      | Replaced                 |
| Period buttons (add/insert/template)                                         | Run-mode `display:none !important`              | `#mobileScriptCoachPeriodJump` dropdown in coach card                                                                                                       | Replaced                 |
| Per-row rep/readiness widgets                                                | Run-mode `display:none !important`              | `.mobile-script-coach-now__score` quick-score (1–5)                                                                                                         | Replaced                 |
| Current play call + navigation                                               | n/a (new view)                                  | `#mobileScriptCoachCall` + Prev/Current/Next/Log Rep/Present                                                                                                | Provided                 |
| Library pane, toolbar, timeline, tools drawer, row edit fields, drag handles | Run-mode `display:none !important`              | **Edit Sheet** toggle (`#mobileScriptEditToggle` → `toggleMobileScriptEditMode`) restores the full builder; bulk building is tablet/desktop-first by design | Intentional (restorable) |
| Mobile coach dock (Script/Call Sheet/Wristband/Game Plan/Dashboard)          | n/a (new chrome)                                | `data-coach-tab` dock always visible for staff; `#mobileCoachLockToggle` for review lock                                                                    | Provided                 |

#### Closed gap

- **Coach phone "publish/lock status"** — now surfaced in the run-mode coach card as a
  publish pill (`mobileCoachTogglePublish`) that toggles the current practice's
  `playerVisible` flag (saving first when needed) and a lock pill
  (`toggleMobileCoachLock`) that mirrors the review-lock state. Closed under **M-030**.

#### Verdict

Every phone-hidden surface is either (a) role-hidden on all devices (intentional,
out of scope for width), (b) replaced by a purpose-built phone surface (overflow menu,
coach card, dock), or (c) intentionally tablet/desktop-first and restorable on staff
phones via Edit Sheet. Staff phone is a distinct run product, not desktop-with-controls-
hidden. All in-scope phone-role capabilities now have a phone surface.

### M-021 - Login visual QA matrix

- Status: `[ ]`
- Priority: P0
- Files: `js/auth.js`, `css/components.css`, tests
- Work:
  - Test:
    - iPhone SE portrait, username focused.
    - iPhone SE landscape, password focused.
    - iPhone 15 Pro Max portrait.
    - Pixel 8 portrait.
    - iPad Mini portrait and landscape.
    - 320px browser with 200% text zoom.
    - Wrong password with keyboard open.
    - Admin to Coach to Player role switching while keyboard is open.
    - Logout then immediate relogin.
- Acceptance:
  - Card remains reachable.
  - Focused field remains visible.
  - Error state does not hide submit or password.
- Verification:
  - Playwright screenshots once browser tooling is available.

### M-022 - Phone header overflow menu

- Status: `[x]`
- Priority: P1
- Files: `index.html`, `css/responsive.css`, `js/app-shell.js`, `js/app-events.js`
- Work:
  - [x] Keep primary header actions visible.
  - [x] Move secondary phone actions into an overflow menu.
  - [x] Show short role/avatar chip; expose full username in menu.
  - [x] Keep brand text ellipsized with `min-width: 0`.
- Acceptance:
  - [x] Header does not crowd at 320px.
  - [x] No action target drops below `44x44`.
  - [x] Full username is discoverable.
- Verification:
  - [x] Browser screenshot at 320px, 375px, 390px, and 200% text zoom.
- Implementation notes (SW v737):
  - Reused the existing `.tool-menu-wrap` / `data-action="toggleParentOpen"` dropdown pattern (already wired for open/close + outside-click in app-events.js) — no new JS dispatch targets needed, so app-shell.js/app-events.js required no changes.
  - Added a `⋯` overflow `.header-overflow` wrapper to `.app-header-actions` containing menu-item duplicates of the secondary actions (Search, Print & Export, Vision Mode, Import/Export) plus an account row (`#headerOverflowAccount`, full `Role: username`) and a Log Out item (`#headerOverflowLogout`). Menu items carry the same `data-auth-player-hide`/`data-auth-admin-only` attributes so auth.js gates them identically (players see only the account row + Log Out).
  - Tagged the inline secondary header buttons (Search, Print, Vision, Settings, Log Out) with `.header-action-secondary`. On any mobile shell (`body.is-mobile-screen`, ≤640px or coarse-pointer ≤820px) those hide and the overflow shows; brand stays ellipsized (`min-width: 0`) and the dark-mode toggle + short role chip (`.auth-user-badge`, capped at `min(120px, 30vw)`) stay inline.
  - Populated `#headerOverflowAccount` / `#headerOverflowLogout` in auth.js alongside the existing badge logic (full username discoverable in the menu even though the inline chip is truncated).
  - Base hide rule scoped as `.app-header .header-overflow { display: none }` (specificity 0,2,0) to beat `components.css` `.tool-menu-wrap { display: inline-flex }`, which loads after layout.css; the `body.is-mobile-screen` show rule lives in responsive.css (loads last) so it wins when the mobile shell is active.
  - Verified via the mobile viewport harness (coach/admin/player at 320/375/390 — zero overflow, zero sub-44px targets) and a headless probe at 320px: secondary buttons compute `display:none`, `⋯` overflow is `flex`, and clicking it opens the menu (`block`).

### M-023 - iPad and tablet responsiveness pass

- Status: `[x]`
- Priority: P0
- Files: `js/app-shell.js`, `css/responsive.css`, page CSS, viewport harness
- Work:
  - Define the tablet contract separately from phone:
    - Staff tablet: near-full editing with tablet-optimized two-pane layouts.
    - Coach tablet: practice run controls plus editable supporting panes.
    - Player tablet: study/presentation-first with roomy navigation.
    - Split-screen iPad: follow `shell-compact` when width is constrained.
  - Audit `shell-tablet`, `is-mobile-screen`, and `is-compact-screen` behavior at iPad sizes.
  - Add iPad Mini, iPad Air/Pro portrait, iPad landscape, and split-screen widths to the routine verification pass.
  - Keep phone-only run mode from taking over full tablet editing layouts.
  - `[x]` Expand touch-tablet shell detection through common iPad Pro dimensions.
  - `[x]` Restore staff tablet Practice Script to a two-pane editing workspace.
  - `[x]` Keep the phone-only current-call coach card from taking over tablet Script.
  - `[x]` Add routine iPad viewport coverage and tablet-shell assertions to the viewport harness.
  - `[x]` Keep touch targets reachable on larger iPads: extend the 44px hit-size rules (playbook sort headers, readiness buttons, nav tabs, player notify) to the `shell-tablet` class so 834px+/1024px iPads outside the coarse-pointer <=820px media query stay reachable. Verified zero small-target warnings across all roles and all iPad viewports.
- Acceptance:
  - iPad portrait does not look like a broken desktop or a stretched phone.
  - iPad landscape preserves the desktop editing value while keeping touch targets reachable.
  - Split-screen iPad behaves predictably and does not strand content below fixed chrome.
  - Player iPad cannot see staff controls and can reach published script/presentation workflows.
- Verification:
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=768x1024,820x1180,834x1112,1024x768,1024x1366 --warn-only --no-screenshots`
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --ipad-viewports --warn-only --no-screenshots`
  - Browser screenshots for iPad Mini portrait/landscape and iPad Pro split-screen.
  - Targeted Script, Call Sheet, Wristband, and Presentation tablet probes.

---

## Phase 3 - High-Risk Page Rebuilds

### M-030 - Practice Script phone run mode

- Status: `[x]`
- Priority: P0
- Files: `index.html`, `js/app-shell.js`, `css/components.css`, `css/responsive.css`
- Work:
  - `[x]` Treat coach phone as Practice Run Mode:
    - `[x]` current period and current play
    - `[x]` previous/next play
    - `[x]` mark result 1-5
    - `[x]` quick rep log
    - `[x]` personnel and assignment summary
    - `[x]` jump to period
    - `[x]` publish/lock status
    - `[x]` full edit sheet only when needed
  - `[x]` Keep full available-play browsing and bulk building tablet/desktop first by hiding it only in phone run mode.
  - `[x]` Add Edit Sheet / Run Mode toggle for staff phones.
  - `[x]` Hide timeline, library, toolbar, period edit fields, column headers, and row readiness widgets in run mode.
- Acceptance:
  - Coach can run practice from a phone without using the full builder.
  - Critical hidden phone controls have replacements.
  - Scoring and navigation remain reachable with the dock present.
- Verification:
  - `node --check js/app-shell.js`
  - Targeted 390x844 staff phone browser probe:
    - default run mode hides editor/timeline/readiness surfaces
    - `Edit Sheet` reveals header, library, and toolbar
    - `Run Mode` restores sideline view
    - score `4` remains active
    - `#mobileScriptCoachNow` controls meet touch target guardrail
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=320x568,390x844,568x320,820x1180 --warn-only --no-screenshots`
  - `node scripts/smoke-check.js` includes a static run-mode contract for markup, actions, mode state, and hidden run-mode surfaces.
- Implementation notes:
  - The run-mode coach card now carries a publish/lock status strip: a publish pill
    (`mobileCoachTogglePublish`) and a lock pill (`toggleMobileCoachLock`).
  - Publish resolves the current practice to its saved record by name+date; when the
    practice is unsaved it offers Save & Publish (`saveScript`) first, then flips
    `playerVisible` and refreshes the saved-scripts list so `getPlayerPublishedScripts`
    picks it up. `_updateMobileCoachPublishStatus()` runs from
    `updateMobileCoachScriptNow()`; the lock pill mirrors `applyMobileCoachLockUi()`.
  - Publish is a mutating action, so it stays gated by the mobile coach lock (the lock
    pill uses the allow-listed `toggleMobileCoachLock` and remains operable).
  - `checkMobileCapabilityMatrix()` asserts both pills and `mobileCoachTogglePublish`
    exist.

### M-031 - Practice Script touch reordering fallback

- Status: `[x]`
- Priority: P1
- Files: `js/script-sort.js`, `js/script-render.js`, `js/script-events.js`, `js/script-selection.js`, `css/script.css`
- Work:
  - `[x]` Add non-drag move controls for touch devices: every play row carries a `↕` move-menu button (`openScriptMoveMenu`) offering move to another period, to top, up, down, and to bottom, plus multi-select moves.
  - `[x]` Periods carry drag-free `▲`/`▼` move buttons (`movePeriod`).
  - `[x]` Preserve keyboard accessibility — move controls are real buttons with `aria-label`s.
- Acceptance:
  - Reordering does not require drag-and-drop on phone (move menu available in Edit Sheet mode).
  - Period context stays visible during reorder.
- Verification:
  - Move-menu code path renders per row and routes through `script-events.js`; run-mode hides the editing tools by design while Edit Sheet exposes them.

### M-031A - Player Script read-only portal

- Status: `[x]`
- Priority: P0
- Files: `index.html`, `js/auth.js`, `css/script.css`, `scripts/smoke-check.js`
- Work:
  - `[x]` Hide staff Script builder header controls from player logins.
  - `[x]` Hide Add Period / From Template controls from player logins.
  - `[x]` Include `data-auth-player-hide` containers in auth UI scanning.
  - `[x]` Restore read-only action filtering so player logins cannot invoke mutating builder actions.
  - `[x]` Keep published script launcher and player swipe view actions available.
  - `[x]` Hide key-player and roster-name hints from player-facing Practice Script cards and swipe rules.
- Acceptance:
  - Player Practice tab only exposes published/loaded scripts and player-facing script rows.
  - Player cannot create periods, edit practice title/date, or use builder controls.
  - Player Practice cards and swipe rules do not imply that only named/key players must learn the play.
  - Coach/admin retain full Script builder access.
- Verification:
  - `node --check js/auth.js`
  - Static smoke contract for player Script builder chrome and read-only action filtering.
  - Targeted player mobile DOM probe.

### M-032 - Call Sheet phone situation-card view

- Status: `[x]`
- Priority: P0
- Files: `js/callsheet-render.js`, `js/callsheet.js`, `css/callsheet.css`, `css/responsive.css`
- Work:
  - `[x]` Default phone to situation-card/call-list view instead of print-like layout.
  - Keep full sheet editing tablet/desktop focused.
  - `[x]` Keep full sheet editing tablet/desktop focused.
  - `[x]` Add phone card render path with stacked situation cards and left/right hash call lists.
  - `[x]` Keep existing add, remove, swap, sort, collapse, and category menu actions reachable in phone cards.
  - `[x]` Re-render Call Sheet when shell size changes so phone/tablet rotation does not keep stale markup.
  - `[x]` Move display and game-plan drawers onto shared layer system.
- Acceptance:
  - Phone call sheet is readable without horizontal body scroll.
  - Situation actions are reachable without dense table editing.
  - Drawer footer respects safe area.
- Verification:
  - Phone screenshots and horizontal overflow assertion.
  - Static smoke contract for phone card render path, phone styling, and shell-size rerender.

### M-033 - Wristband phone card editor

- Status: `[x]`
- Priority: P0
- Files: `js/wristband-render.js`, `js/wristband-cell-popup.js`, `js/wristband-runtime.js`, `css/wristband.css`
- Work:
  - `[x]` Phone defaults to card-by-card cell editor and searchable library.
  - `[x]` Separate classic phone editing from the printed wristband grid by rendering row cards.
  - `[x]` Reuse existing cell popup/search/edit flow from each phone row.
  - `[x]` Re-render on phone/tablet shell changes so rotation does not leave stale grid markup.
  - `[x]` Use explicit horizontal-scroll affordance only where unavoidable (single-column grid, soft-wrap calls, no body overflow).
- Acceptance:
  - Small phone width does not force body-level horizontal overflow.
  - Cell editing and search are reachable with keyboard open.
- Verification:
  - 320px and 390px viewport checks.
  - Static smoke contract for phone row editor render path and 44px row controls.

### M-034 - Playbook phone action/filter sheets

- Status: `[x]`
- Priority: P1
- Files: `index.html`, `js/playbook-render.js`, `js/playbook-chrome.js`, `css/playbook.css`, `css/responsive.css`
- Work:
  - `[x]` Use cards on phone; table on tablet/desktop (`#pbCards` / `.pb-card` render path).
  - `[x]` Consolidate primary actions into one phone action sheet (`#pbActionSheet`): Add Play, Present, Analytics, and Data grouped in a bottom sheet on `body.shell-phone`; the desktop `.pb-utility-group` is hidden on phone.
  - `[x]` Consolidate filters into one filter sheet with active-filter count (`#pbFilterDrawer` + `#pbFilterCount`).
  - `[x]` Use disclosure for secondary metadata (More Filters disclosure + card pills).
- Acceptance:
  - Phone toolbar is not a compressed desktop toolbar.
  - Filters are reachable and resettable.
  - No body-level horizontal scroll.
- Verification:
  - Action sheet routes through `openLayer()`/`closeLayer()` for body lock + safe-area; toggle is phone-only via `body.shell-phone`.
  - Phone screenshots and active-filter interaction test.

### M-035 - Defensive Tendencies dedicated mobile layout

- Status: `[x]`
- Priority: P1
- Files: `css/tendencies.css`, `js/tendencies*.js`
- Work:
  - [x] Add explicit 760px and 560px mobile sections.
  - [x] Convert stats to two-column compact grid.
  - [x] Move row actions into a menu.
  - [x] Use bottom sheets for detail/filter surfaces.
  - [x] Clamp tooltip/popover width to `calc(100vw - 24px)` and both left/right bounds.
- Acceptance:
  - Opponent detail header and actions do not collide.
  - Tables do not force body-level horizontal overflow.
  - Touch users can access hover-dependent details.
- Verification:
  - Phone and tablet screenshots.
  - Tooltip position test at 320px.
- Implementation notes (SW v732):
  - `.td-tooltip` width clamped to `min(320px, calc(100vw - 24px))`; `showPlayTooltip` now clamps `left` within both bounds using the measured tip width.
  - 760px breakpoint: `.td-stats-grid`, `.td-stats-bar` two-column compact grids.
  - 560px breakpoint: kebab `.td-play-menu-btn` replaces inline row buttons (`openTendenciesPlayMenu` reuses `_showTdPlayContextMenu` via a synthetic anchor event; registered in `_ELEMENT_FNS`); `.td-filter-panel` becomes a bottom sheet with `.td-filter-backdrop` + `.td-filter-close`.

### M-036 - Game Plan mobile action hierarchy

- Status: `[x]`
- Priority: P1
- Files: `css/gameplan.css`, `js/gameplan-*.js`
- Work:
  - [x] Keep search, active plan, and Add/Run primary.
  - [x] Collapse advanced filters by default.
  - [x] Move bulk operations to action sheet.
- Acceptance:
  - Toolbar height stays reasonable on phone.
  - Bulk actions remain available but secondary.
- Verification:
  - 390x844 and 844x390 screenshots.
- Implementation notes (SW v733):
  - Advanced filters already default-collapsed (`_gpFilters.showAdvanced: false`); search, formation, "Add Selected to…", and matchup chips stay primary in `.gp-toolbar`.
  - Bulk operations (`☑ All visible` / `▢ None` / `⇄ Invert` / `➕ Add all visible`) move into a phone-only bottom action sheet: `.gp-library-bulk.gp-bulk-open` with `.gp-bulk-backdrop`, `.gp-bulk-sheet-header` + `.gp-bulk-close`, opened by the `.gp-bulk-trigger` (`⋯ Bulk`) in the library header via new `toggleGamePlanBulkSheet()` (`_gpShowBulkSheet` state). Inline on tablet/desktop.

### M-037 - Dashboard role layouts

- Status: `[x]`
- Priority: P2
- Files: `css/dashboard.css`, `js/dashboard*.js`
- Work:
  - [x] Split into phone summary, tablet command center, and desktop command center patterns.
  - [x] Use container behavior inside cards where practical.
  - [x] Remove viewport-width font scaling that violates CSS guardrail.
- Acceptance:
  - Dashboard remains usable at phone sizes and split-screen tablet widths.
  - `css/dashboard.css` no longer scales font size with viewport width.
- Verification:
  - `node scripts/smoke-check.js` no longer reports dashboard viewport font sizing.
- Implementation notes (SW v734):
  - Replaced `.player-home-hero h2` `clamp(1.5rem, 5vw, 2.75rem)` with token `--font-size-4xl`; `css guardrails ok` now passes (no viewport font scaling).
  - Hero size hierarchy now token-based: desktop `--font-size-4xl` (32px) → tablet/mobile `--font-size-3xl` (28px) → narrow phone `--font-size-2xl` (24px).
  - Phone summary / tablet command center / desktop layouts already split via existing role-based body classes (`is-phone-screen`, `is-mobile-screen`, `data-auth-role`) and the `(pointer: coarse) and (max-width: 820px)` split-screen breakpoint; cards collapse to single column on phone and split-screen tablet.

### M-038 - Installation phone cards

- Status: `[x]`
- Priority: P2
- Files: `css/installation.css`, `js/installation*.js`
- Work:
  - [x] Phone uses week/day cards and expandable install items.
  - [x] Provide Move Up/Down/To Day controls where drag exists.
- Acceptance:
  - [x] Phone workflow does not require drag.
  - [x] Matrix/timeline remains tablet/desktop.
- Verification:
  - [x] Phone keyboard and touch test.
- Implementation notes (SW v735):
  - The Installation module is a flat per-category checklist (10 categories: personnel, formation, motion, etc.), not a week/day/timeline structure — so "week/day cards" and "Move To Day" do not apply. Deliverable instead replaces the touch-hostile drag handle with explicit, functional Move Up/Down buttons on phone.
  - Drag-reorder was previously **cosmetic**: `renderInstallCategoryDetail` sorted installed-first then alphabetical and never read `data.order`. Render now honors `data.order[cat.id]` as a secondary sort key (after installed-first, before alphabetical), so both legacy drag and the new buttons actually persist.
  - Added `getInstallDisplayOrder(categoryId)` (shared display-order helper), `moveInstallItem(categoryId, value, delta)`, and `moveInstallItemUp(el)`/`moveInstallItemDown(el)` in `js/installation.js`; swaps stay within the same install-state group to keep installed-first stable, then persist the full order via `saveInstallationData` + `renderInstallation`.
  - Added `.install-item-move` with two `<button type="button" class="install-item-move-btn">` (↑/↓, 36px touch targets, `aria-label`) to the install-item template; `type="button"` prevents toggling the label's hidden checkbox. Buttons omitted in Smart Play mode.
  - Registered `moveInstallItemUp`/`moveInstallItemDown` in `_ELEMENT_FNS` (app-events.js) and synced AGENTS.md.
  - CSS: move buttons hidden by default (drag handle shown on desktop); new `@media (max-width: 560px)` hides `.install-item-drag`, shows `.install-item-move`, full-width search, larger touch padding, and hides the play-count badge to reduce phone crowding.

### M-039 - Identity and Offense Builder quick-edit mode

- Status: `[x]`
- Priority: P2
- Files: `css/identity.css`, `css/offense-builder.css`, `js/identity.js`, `js/offensebuilder.js`
- Work:
  - [x] Treat phone as review and quick-edit mode.
  - [x] Use accordion sections and sticky Save bar.
  - [x] Validate color picker, roster/personnel controls, and multiline editors with keyboard open.
- Acceptance:
  - [x] Configuration pages are operable on phone without pretending to be full desktop.
  - [x] Sticky Save bar does not cover focused fields.
- Verification:
  - [x] Phone keyboard-open screenshots.
- Implementation notes (SW v736):
  - Both modules are read-heavy reference/quick-edit pages, not data-entry config pages: Identity is a read-only render of `VISION_2026`, and Offense Builder's only edit is the star rating (auto-saves via `obSetRating`). Neither has a color picker, roster control, multiline editor, or a traditional Save button — those live in Team Settings. So "sticky Save bar" and "color picker / multiline keyboard" validation are N/A here; the deliverable focuses on phone-friendly review + quick-edit instead.
  - **Identity accordion (phone):** `_idCard` now renders the card title as a `<button class="id-card-title" data-action="toggleIdentityCard" aria-expanded>` with a chevron; added `toggleIdentityCard(el)` (toggles `id-card-collapsed` on the nearest `.id-card`, updates `aria-expanded`). `renderIdentity` sets module flag `_idCollapseCards = body.is-phone-screen` so the 12 cards render collapsed by default on phone only. Registered `toggleIdentityCard` in `_ELEMENT_FNS` (app-events.js) + synced AGENTS.md.
  - **Identity CSS:** `.id-card-title` reset to a borderless inline-flex button (identical desktop look, `cursor: default`); `.id-card-chevron` hidden by default. New `@media (max-width: 560px)`: chevron shown, `.id-card-collapsed .id-card-body { display:none }`, rotated chevron when collapsed, 44px tappable header, stacked hero with full-width action buttons. On desktop/tablet the collapse class has no effect (bodies always visible), so rotating phone→desktop never hides content.
  - **Offense Builder CSS:** added `@media (max-width: 560px)` enlarging `.ob-star` tap targets to 36px (quick-edit ratings are thumb-friendly) and tightening detail-section spacing. The existing 640px breakpoint already handles single-column stacking, full-width toolbar inputs, and the 3-up stat grid; OB search/filter use direct listeners so keyboard focus is preserved.

### M-040 - Player presentation orientation stability

- Status: `[x]`
- Priority: P1
- Files: `js/play-presentation.js`, `css/play-presentation.css`
- Work:
  - `[x]` Fix portrait player presentation cut-off by letting the presentation body scroll.
  - `[x]` Add safe-area bottom padding so the rule section clears mobile browser controls.
  - `[x]` Recalculate current card after orientation settles (viewport sync runs on `resize`/`orientationchange`/`visualViewport` and the diagram re-renders via the ResizeObserver at the new size).
  - `[x]` Preserve current play identity, not pixel scroll position (navigation is `playPresentationState.index`-based, so orientation changes never lose the active play).
  - `[x]` Notched landscape left/right safe areas: `.pp-header`/`.pp-footer` use `env(safe-area-inset-left/right)` so controls clear the notch in both landscape orientations.
  - `[x]` Show rotate recommendation only when current mode cannot fit: a dismissible `#playPresentationRotateHint` appears only on a mobile portrait viewport when the active mode overflows the body, and auto-hides in landscape, on fit, after dismissal, and on close.
- Acceptance:
  - Player rule text at the bottom of script presentation is reachable in portrait.
  - Orientation change preserves active play.
  - Landscape phone controls respect safe areas.
- Verification:
  - Static smoke contract for portrait player presentation scroll and bottom padding.
  - Targeted player portrait presentation probe.
  - Headless probe confirmed the rotate hint shows only on portrait overflow, hides in landscape, re-shows in portrait, persists dismissal, and clears on close with no page errors.

### M-041 - True iPad presentation and PWA/fullscreen fallback

- Status: `[x]`
- Priority: P0
- Files: `manifest.json`, `index.html`, `js/app-shell.js`, `js/play-presentation.js`, `css/play-presentation.css`, `js/storage.js`, `scripts/smoke-check.js`
- Work:
  - `[x]` Verify manifest, viewport-fit, Apple web app metadata, maskable icons, and network-first app-shell service worker behavior exist.
  - `[x]` Add canonical display-mode detection for browser, standalone, fullscreen, Fullscreen API state, iPadOS-style touch tablets, orientation, and presentation-active state.
  - `[x]` Add iPad Safari “Open Full Screen on iPad” instruction sheet with persisted dismissal state (`PRESENTATION_IPAD_HELP_DISMISSED`) and reopen via the fullscreen helper button.
  - `[x]` Add presentation setup sheet (⚙ header button) for source, order (listed/reverse), starting play, notes/personnel/assignment/defense visibility, auto-advance (0/5/10/15/30s), and theme (auto/dark/light); persisted to `PRESENTATION_SETUP`.
  - `[x]` App-level presentation chrome contract already hidden by the fixed full-screen overlay at `--z-skip-link` with `body.play-presentation-open{overflow:hidden}`; setup/help sheets layer above it via `openLayer`.
  - `[x]` Add explicit fullscreen enter/exit toggle button, `fullscreenchange`/`fullscreenerror` handling, and rejected-promise feedback (toast on desktop, iPad help sheet on iPadOS Safari).
  - `[x]` Restore originating page, selected play, focus, filters, and scroll position on exit (returnFocus restored, row reselected on open; setup/help/auto-advance all torn down on close).
- Acceptance:
  - iPad browser mode gets a clean app-level presentation even when Safari chrome cannot be hidden.
  - Home Screen/PWA mode and Fullscreen API mode expose reliable state through shared dataset attributes.
  - Presentation exit never leaves the app shell hidden, body locked, or focused on a removed element.
- Verification:
  - `[x]` Static smoke for manifest/PWA metadata, display-mode dataset contract, and fullscreen event hooks (smoke-check green at v731).
  - `[x]` Headless probe confirmed setup sheet open/close, order reverse keeps play in view, theme override sets `data-pp-theme`, auto-advance timer start/stop, fullscreen button visibility, and per-section coach visibility gating (defense/notes/coaching/rules/call) with no page errors.
  - Manual Safari/Home Screen device check still recommended for true iPad Full Screen flow.

### M-042 - Projector clean view, Wake Lock, detail panel, and telestrator

- Status: `[x]`
- Priority: P1
- Files: `js/play-presentation.js`, `css/play-presentation.css`, presentation setup/layer files as they split out
- Work:
  - `[x]` Add Projector Clean View toggle that hides touch instructions, noncritical HUD, coach-only notes when selected, edit/account controls, and noncritical toasts.
  - `[x]` Add HUD auto-hide with tap/pointer reveal and controls that stay clear of diagram content.
  - `[x]` Add optional detail panel: side panel on iPad landscape, bottom sheet on portrait, internal scroll only.
  - `[x]` Add Wake Lock toggle with explicit user action, release on exit/hidden page, and graceful fallback.
  - `[x]` Add optional session-local telestrator with pen, arrow/circle, eraser, clear, undo, line width, high-contrast colors, Pointer Events, Apple Pencil support, and resize-aligned coordinates.
  - `[x]` Add zoom-to-fit, manual zoom/pan, and reset-view controls that do not conflict with swipe navigation.
- Acceptance:
  - Projected output avoids app/account/edit UI and preserves high contrast.
  - Drawing and zoom gestures do not accidentally navigate plays or scroll the page.
  - Wake Lock failure never blocks presentation.
- Verification:
  - Presentation portrait/landscape screenshot set.
  - Pointer/touch drawing smoke or browser probe.
  - Wake Lock unavailable fallback test.
- Implementation notes (SW v738):
  - Added a `🎦` Projector Clean View toggle (`#playPresentationCleanBtn`, `togglePlayPresentationCleanView`) in the presentation header. Session-local (resets on every open/close).
  - Clean View sets `data-pp-clean="1"` on the overlay; CSS hides the mode switcher, source label, footer touch hints, and `.pp-coach-section-notes` so projected output stays diagram + call.
  - HUD auto-hide: while Clean View is active the header fades out after `PLAY_PRESENTATION_HUD_IDLE_MS` (3.5s) via `data-pp-hud-hidden`; any `pointermove`/`pointerdown`/tap re-reveals it (`handlePlayPresentationPointerActivity` → `revealPlayPresentationHud`). Controls remain in the header/footer chrome, clear of the diagram.
  - Non-critical presentation toasts route through `playPresentationToast()`, which stays silent while Clean View is on (fullscreen-blocked fallback included).
- Implementation notes (SW v739):
  - Added a `☀️` Wake Lock toggle (`#playPresentationWakeBtn`, `togglePlayPresentationWakeLock`). Hidden when `navigator.wakeLock` is unavailable.
  - Requires an explicit tap; `requestPlayPresentationWakeLock()` acquires a screen sentinel, `releasePlayPresentationWakeLock()` releases it. Released on presentation close and `playPresentationWakeLockDesired` reset.
  - Auto-reacquires on `visibilitychange` when the tab returns to visible and the user still wants it (browser auto-releases on hide).
  - Graceful fallback: unsupported or rejected requests surface a non-blocking toast and never interrupt the presentation.
- Implementation notes (SW v740):
  - Added floating diagram zoom controls (`.pp-zoom-controls`: `zoomPlayPresentationOut`/`resetPlayPresentationZoom`/`zoomPlayPresentationIn`). Reset doubles as a percentage readout and zoom-to-fit.
  - Zoom range 100%-400% (step 50%); the canvas gets a `translate/scale` transform with pan clamped to the frame bounds.
  - Drag-to-pan via Pointer Events (`attachPlayPresentationPan`) engages only while zoomed (mouse/touch/Apple Pencil). The frame switches to `touch-action: none` so panning never scrolls the page.
  - Swipe navigation is suppressed while zoomed (`playPresentationZoom.scale > 1`), so panning never changes plays. Zoom resets on every play change, open, and close.
  - Remaining: detail panel still pending.
- Implementation notes (SW v741):
  - Added a `✏️` telestrator toggle (`#playPresentationTeleBtn`, `togglePlayPresentationTelestrator`) plus a floating toolbar (`#playPresentationTeleBar`): pen/arrow/circle/eraser tools, five high-contrast color swatches, three line widths (S/M/L), and undo/clear actions.
  - Session-local: strokes are stored as normalized `0..1` points and replayed in order on a per-frame overlay canvas (`.pp-telestrator-canvas`), so they stay aligned across resize/rotation. Undo pops the last stroke; clear empties the list.
  - Drawing uses Pointer Events with `setPointerCapture` and `preventDefault` (mouse/touch/Apple Pencil); the overlay canvas captures pointers so drawing never pans or swipes. Eraser uses `destination-out` compositing.
  - Telestrator disables and clears on every play change, open, and close. Toolbar hides alongside the HUD in Clean View auto-hide.
  - Remaining: detail panel still pending.
- Implementation notes (SW v742):
  - Smarter landscape: on a mobile/tablet viewport, rotating to landscape now auto-engages Projector Clean View (`autoApplyPlayPresentationLandscapeCleanView`), and returning to portrait restores the full HUD. A manual `🎦` toggle sets `playPresentationCleanViewUserSet` so the coach's explicit choice wins for the rest of the session.
  - Added an in-landscape projector install prompt (`#playPresentationProjectorPrompt`). iPad/iOS Safari cannot hide its address bar or tab bar from web code, so the only chrome-free projector view is the installed PWA. The prompt appears top-center on iPad Safari in landscape (non-standalone, help not dismissed) and its "Show me" button opens the existing Add-to-Home-Screen guide; dismissible for the session.
  - Documented the platform limit: true full-screen on iPad = Add to Home Screen (manifest `display: standalone` + Apple meta tags already set). Desktop/Chrome still use the real Fullscreen API via the `⛶` button.
  - Remaining: detail panel still pending.
- Implementation notes (SW v743):
  - Added an optional detail panel (`ℹ️` `#playPresentationDetailBtn` → `togglePlayPresentationDetailPanel`). It surfaces the full play detail (call structure, situation, defensive look, coaching points, player rules, and coach notes) without leaving the current Minimum/Player/Coaches mode.
  - Renders as a right-side panel in landscape and a bottom sheet in portrait (`@media (orientation: portrait)`); the panel body is the only scroll surface (`overflow-y:auto` + `overscroll-behavior: contain`).
  - Content re-renders on every play change and resets/closes on open and close. Extracted `getPlayPresentationDetailRowGroups()` so the panel and the Coaches-mode sections share one row definition.
  - M-042 complete: clean view, HUD auto-hide, Wake Lock, zoom/pan, smarter landscape + projector prompt, telestrator, and detail panel all shipped.

---

## Phase 4 - Automated Mobile Test Harness

### M-050 - Viewport test harness

- Status: `[~]`
- Priority: P0
- Files: `scripts/`, optional test dependencies
- Work:
  - `[x]` Installed Playwright outside the repo at `~/.codex/tools/mobile-debug`.
  - `[x]` Installed external debugging packages: `puppeteer-core`, `@axe-core/playwright`, `pixelmatch`, and `pngjs`.
  - `[x]` Added `scripts/mobile-viewport-check.mjs`.
  - `[x]` Runner starts a no-cache static server when `--url` is not supplied.
  - `[x]` Runner stubs local auth and sync endpoints for static testing.
  - `[x]` Runner can save screenshots and `.mobile-debug/mobile-viewport-report.json`.
  - `[x]` Cover Admin, Coach, and Player where possible.
  - `[x]` Report canonical `device`, `displayMode`, `standaloneDisplay`, `fullscreenApi`, `ipados`, and `presentation` state.
  - `[ ]` Decide whether to make this a required gate or a manual debug command.
- Required viewports:
  - `[ ]` 320x568
  - `[ ]` 360x640
  - `[ ]` 375x667
  - `[ ]` 390x844
  - `[ ]` 393x852
  - `[ ]` 412x915
  - `[ ]` 568x320 landscape
  - `[ ]` 667x375 landscape
  - `[ ]` 844x390 landscape
  - `[ ]` 768x1024
  - `[ ]` 820x1180
  - `[ ]` 1024x768
  - `[ ]` 834x1112
  - `[ ]` 1024x1366
- Acceptance:
  - Runner can load local app and authenticate with local-dev roles.
  - Runner can report console errors, horizontal overflow, and missing touch targets.
- Verification:
  - `node --check scripts/mobile-viewport-check.mjs`
  - `node scripts/mobile-viewport-check.mjs --roles=admin,coach,player --viewports=320x568,390x844,568x320,820x1180 --warn-only --no-screenshots`
  - `npm` remains outside the app runtime; browser/debug packages are installed under `~/.codex/tools/mobile-debug`.

### M-051 - Required automated assertions

- Status: `[~]`
- Priority: P0
- Files: viewport test harness
- Assertions:
  - `[x]` `document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1` unless approved horizontal wrapper is active.
  - `[x]` No visible standalone phone control has hit box below `44x44`.
  - `[x]` Phone startup must expose `#mainApp`, the tab bar, and an active panel after auth.
  - `[x]` No fixed element overlaps active bottom navigation or safe area.
  - `[x]` Canonical display-mode/device/presentation dataset fields are present and valid after auth.
  - `[ ]` Focused input remains inside `visualViewport` after keyboard resize.
  - `[x]` Opening a blocking layer prevents background scrolling.
  - `[x]` Closing a layer restores scroll and focus.
  - `[x]` Orientation change preserves active page and selected record/play.
  - `[~]` No critical action is hidden solely because width is small.
  - `[ ]` Text at 200% zoom remains readable and controls remain operable.
  - `[x]` Player cannot see staff controls; coach/admin can reach promised mobile capabilities.
- Verification:
  - `mobile-viewport-check.mjs` `probeLayerScrollLock` drives the shipped `openLayer`/`closeLayer` machinery with a synthetic blocking overlay on phone roles: asserts `scrollOwner="layer"`, `body.app-layer-locked` (position fixed), background scroll is pinned while locked, then scroll position and focus are restored on close (`layerLockBroken` gate). Full matrix passes 12/12.
  - `probeRoleRestrictions` reads `body.dataset.authRole`, then confirms no forbidden control (`[data-auth-admin-only]`, `[data-auth-edit-only]`, `[data-auth-player-hide]`) leaks visibly for the role and every promised tab in `AUTH_ROLE_TABS` is reachable (`roleRestrictionBroken` gate). This also backs the "no critical action hidden at small width" assertion for tabs + staff controls; the full critical-action set stays `[~]` pending the M-020 capability matrix.
  - `probeOrientationPersistence` selects an available content tab (and a script selection when present), swaps the viewport width/height to rotate, then asserts the active panel and selection survive the rotation before restoring the viewport (`orientationBroken` gate).
  - `visualViewport` keyboard occlusion and 200% browser text zoom remain `[ ]`: headless Chromium cannot emulate a soft keyboard / independent `visualViewport` resize or true browser text zoom, so these are deferred to manual/visual QA (M-021).

### M-052 - Expanded role/page/mobile regression matrix

- Status: `[ ]`
- Priority: P1
- Files: `scripts/mobile-viewport-check.mjs`, optional screenshot baselines under `.mobile-debug/`
- Work:
  - Expand automated coverage to the attached audit matrix:
    - Phones: 320x568, 360x800, 375x667, 390x844, 393x852, 412x915, 430x932.
    - Tablets/iPads: 768x1024, 810x1080, 820x1180, 1024x768, 1080x810, 1180x820, 1366x1024.
    - Desktop smoke sizes: 1280x720, 1366x768, 1440x900, 1920x1080.
  - Add state probes for login, role dashboards, Practice Script run/full views, Call Sheet launcher/situation, Wristband card/cell editor, Playbook/detail, Defensive Tendencies, Game Plan, presentation setup, portrait/landscape presentation, fullscreen fallback, bottom-sheet scroll lock, orientation restore, and role restrictions.
  - Generate screenshot sets for major states when explicitly requested.
- Acceptance:
  - Harness can report per-role/per-viewport failures without stopping the whole run unless strict mode is enabled.
  - Regression output identifies the active page, display mode, device class, scroll owner, presentation state, overflow, touch target failures, console errors, and fixed-element overlap.
- Verification:
  - `node --check scripts/mobile-viewport-check.mjs`
  - Representative no-screenshot run across at least phone, tablet, and desktop sizes.

---

## Current Full Smoke Status

Current status: full `node scripts/smoke-check.js` is green as of 2026-07-08.
Do not treat the older blocker list below as current work; it was consolidated
or completed during later hardening passes.

---

## Current Mobile Follow-Up

Use `docs/roadmaps/CONSOLIDATED_ROADMAP.md` as the active queue. The current mobile items are:

1. `[x]` Notifications/offline polish for opt-in, denied, offline, and newly published practice states.
2. `[x]` iPad player screenshot pass across Home, Playbook, Practice, Swipe View, Quiz, Leaderboard, and Questions.
3. `[ ]` Player delight pass for quiz answers, streaks, sticker awards, and ready confirmation.
4. `[~]` Practice/Home polish follow-up with real team data. Player Home now
   prioritizes one Next up action (in-progress homework, current practice,
   unread updates, or playbook), alongside a compact Practice / Homework /
   Updates status strip. Confirm the hierarchy with a populated team release.
5. `[ ]` Safe-area/body-lock QA for full-screen drawers, modal footers, coach dock, and landscape presentation controls.
6. `[ ]` Decide whether the viewport harness becomes a required ship gate.
7. `[ ]` Add or document manual coverage for soft-keyboard `visualViewport` resize and 200% text zoom.
8. `[~]` Discussion and alert routing polish. The notification drawer now uses the shared layer/body-lock contract, and player discussion alerts reopen the exact published practice and Swipe View thread. Confirm this flow with a real player comment and coach reply on phone and desktop.

---

## Running Completed List

- `[x]` M-001 - Shell chrome measurement: measured header, tabs, and coach dock drive mobile CSS vars.
- `[x]` M-002 - Login short-screen and keyboard behavior: login card and focused fields stay reachable on short/keyboard screens.
- `[x]` M-003 - Player phone header touch targets: player header controls meet the 44px phone target.
- `[x]` M-004 - Auth session syntax/expiry repair: expired sessions clear cleanly and `auth.js` parses.
- `[x]` M-005 - Regression guards and cache bump: early mobile smoke guards and cache versioning were added.
- `[x]` M-006 - Editor form-field sanitizer regression: `sanitizeHTML()` no longer strips `input`/`select`/`textarea`, so the play editor and other `setInnerHTML()` panels render their fields and accept typing again.
- `[x]` M-007 - Sticky toolbars float/overlap fix: script + dashboard sub-toolbars now pin to the measured `--app-header-height` + `--app-tabs-height` instead of hardcoded pixel offsets.
- `[x]` M-010 partial - Responsive state contract: canonical `shell-*` classes/data states, display-mode/device/orientation/presentation datasets, and mobile no-playbook startup open the app shell.
- `[x]` M-011 - Scroll ownership: mobile shells report document scroll ownership; the viewport harness checks phone roles and runs a per-tab scroll-ancestry probe confirming a single vertical owner per page.
- `[x]` M-012 partial - Shared layer/body lock: `openLayer()` / `closeLayer()` freeze and restore body scroll, suppress background touchmove, add safe-area hooks, trap and return focus, and now wrap Play Presentation plus the Call Sheet display panel, Call Sheet game plan drawer, Wristband cell popup, Script tools drawer, and command palette.
- `[x]` M-031 - Practice Script touch reordering fallback: per-row `↕` move menu and period `▲`/`▼` buttons give a complete drag-free, keyboard-accessible reorder path.
- `[x]` M-013 partial - Touch-target guardrail: shared controls and phone viewport checks catch undersized standalone targets.
- `[x]` M-014 - Development horizontal overflow detector: `bcDebugMobileOverflow()` reports visible overflow suspects.
- `[x]` M-015 partial - Reduced motion: global reduced-motion guardrail is covered by smoke checks.
- `[x]` M-023 partial - iPad/tablet responsiveness: touch-tablet shell detection covers iPad Pro, staff tablet Script keeps a two-pane editing layout, and the viewport harness has iPad assertions.
- `[x]` M-030 partial - Practice Script phone run mode: staff phones get current-call controls, scoring, period jump, log/present actions, and an Edit Sheet toggle.
- `[x]` M-031A - Player Script read-only portal: player logins see published/loaded scripts and cannot create/edit builder content.
- `[x]` M-031A follow-up - Player Practice cards and swipe rules hide key-player/roster-name hints so every player treats each rep as required learning.
- `[x]` M-032 partial - Call Sheet phone cards: phones render stacked situation cards with readable left/right hash call lists and reachable add/remove/swap/category actions.
- `[x]` M-033 partial - Wristband phone editor: classic wristbands render as tappable row cards on phones while tablet/desktop keep the printed card grid.
- `[x]` M-040 partial - Player presentation cut-off: portrait player presentation scrolls and clears bottom browser controls.
- `[x]` M-050 partial - Viewport harness: `scripts/mobile-viewport-check.mjs` runs local auth/viewport checks for admin, coach, and player.
- `[x]` M-051 partial - Automated assertions: horizontal overflow, phone startup, fixed overlap, touch target, and player-control assertions have initial coverage.
- `[x]` M-052 partial - iPad player visual audit: local Playwright screenshot pass now covers Home, Playbook, Practice, Swipe View, Quiz, Leaderboard, and Questions; Swipe View tablet portrait keeps the call/rule rail readable.
- `[x]` Player notification/offline polish: Player Home, notification drawer, and push setup states now use calmer opt-in/denied/offline/retry copy and keep Practice availability explicit.
