# BCOffense Desktop UI QA Checklist

This checklist covers 100 audit points from sign-in through the desktop workbenches, player study, settings, and print. A checked item means all applicable variants have evidence. Record partial coverage in the audit log and leave the item open.

## Test approach

- Start in local Chromium at 1280×800 with signed-out, admin, full coach, managed coach, and player sessions as applicable. Run layout passes at 1440×900, 1920×1080, and around the relevant narrow and short desktop breakpoints. Cover light and dark themes, 125% and 200% zoom, and critical flows in desktop Safari and Firefox. Record which engine and browser actually ran.
- Seed fresh, typical, and dense workspaces with long calls, duplicate names, personnel variants, missing media, saved drafts, and published player content. Use disposable local data and route fixtures for remote writes, notifications, publish, season transitions, and restore.
- Reconcile source entry points and the rendered UI, including actions that appear only in a submenu, on a selected row, or after a deferred feature loads. Give each distinct user-facing trigger and role/state variant a record. Sample equivalent repeated rows across list positions and exercise every distinct action or data argument that changes behavior.
- Record the point, route, control, role, setup, browser/viewport/theme, expected result, actual result, and evidence. Use **Pass**, **Fail**, **Blocked**, or **N/A** at the control level. Document why an entry is blocked or inapplicable. Confirm each observed change against the expected data, including reload where relevant.
- Inspect screenshots for geometry, typography, and styling. Verify interactions through the normal UI with actual pointer or keyboard input. A dialog opening, a toast, or a handler resolving covers only that portion of the action.

The [surface inventory](UI_SURFACE_INVENTORY.md) defines layer and scroll ownership. The [Coach Grid theme](COACH_GRID_THEME.md) defines the visual baseline. The [Playwright config](tests/playwright.config.js) and [screenshot spec](tests/specs/05-screenshots.spec.js) show the starting browser and screenshot coverage.

## Which tests to run

| Change | During the edit |
| --- | --- |
| Checklist wording or other Markdown-only edits | Check the Markdown, links, numbering, and diff. |
| One local visual or interaction fix | Reproduce and retest the exact case. Run the affected desktop spec or a narrow `--grep` selection. Run `npm run check:quick` for the batch. |
| Shared menu, modal, layout, or formatter | Add targeted checks on representative consumers, roles, and relevant desktop widths. Add Safari/WebKit for engine-sensitive behavior and a focused touch check when the shared path or breakpoint can affect it. |
| Shared persistence, permissions, publish, or recovery | Run the affected contract and browser specs. Exercise reload and the relevant error, retry, or role path with isolated fixtures. |
| Release candidate | Run the repository’s full release gate for the exact commit being shipped. |

Use `npm run test:e2e:local -- specs/<file>.spec.js` for the loopback browser run. See the [repo workflow](AGENTS.md#workflow) and the [release gate](scripts/release-quality-gate.sh).

## 01–07 · Audit setup

- [ ] **01. Pin the build.** Record the commit, browser version, viewport, zoom, theme, role, and fixture for each run.
- [ ] **02. Seed representative workspaces.** Prepare fresh, typical, and dense local datasets. Verify fixture counts and expected values before using them for assertions.
- [ ] **03. Run the desktop matrix.** Cover the viewport, theme, zoom, and browser combinations in the test approach. Record engine or environment gaps.
- [ ] **04. Inventory reachable controls.** Reconcile the named surface registry, source handlers, and rendered UI. Include toolbar and row actions, menus, headers, links, pickers, shortcuts, and drag handles.
- [ ] **05. Record control coverage.** Track alternate entry points, role restrictions, visible and disabled states, and outcomes using the evidence fields above.
- [x] **06. Establish the automated baseline.** Run quick checks, the static UI audit, and focused local desktop browser specs. Record results with the tested commit.
- [ ] **07. Capture visual baselines.** Capture representative tabs, layers, and populated, empty, selected, and error states with deterministic fixtures.

## 08–15 · Sign-in, header, and navigation

- [x] **08. Sign-in.** Exercise mouse submit and Enter, password reveal, invalid credentials, loading, and retry. Verify the correct workspace opens.
- [x] **09. Account lifecycle.** Verify invite, set or reset password, account security, expired session, logout, and return through a supported deep link.
- [ ] **10. Role-specific UI.** Compare admin, full coach, managed coach with and without grants, and player. Check direct routes and alternate entry points against the same permissions.
- [x] **11. Navigation.** Open every primary tab and Utilities destination. Check selected state, keyboard movement, saved tab, and focus across tab changes.
- [x] **12. Header and overflow.** Exercise Search, Print, Players, Vision, Refresh, Theme, Settings, Help, Account Security, and Log Out wherever each is offered.
- [x] **13. Command palette.** Open by shortcut and button, search for plays and commands, check empty results, select with arrows and Enter, and dismiss with Escape.
- [ ] **14. Help and shared panels.** Verify context help, shortcuts, About, Terms, quick tools, and Page Actions. Check Back, close, and focus when switching surfaces.
- [ ] **15. Startup and refresh.** Follow clean startup, warm reload, no Playbook, slow loading, and refresh with unsaved work. Compare the status and actual destination.

## 16–24 · Shared visuals and controls

- [ ] **16. Visual hierarchy.** Inspect alignment, density, spacing, icon consistency, and action emphasis against the Coach Grid reference.
- [ ] **17. Text and color.** Check long calls, names, notes, contrast, placeholders, and status labels in both themes. Important meaning remains legible when color is hard to distinguish.
- [ ] **18. Scroll ownership.** Scroll libraries, tables, boards, and drawers independently. Sticky bars stay positioned and row jumps leave the app tabs visible.
- [ ] **19. Dropdowns and context menus.** Open near viewport edges and after scroll. Verify anchoring, clipping, selected value, keyboard behavior, outside click, and Escape.
- [ ] **20. Modals and drawers.** Verify title, initial focus, Tab and Shift+Tab, actionable footer, and closing. Exercise nested layers, long content, focus return, and scroll restoration.
- [ ] **21. Button states.** Verify hover, focus, pressed, selected, disabled, and pending states. Check accessible names and single application when activated rapidly.
- [ ] **22. Filters and sorts.** Exercise each option, representative combinations, counts, no results, clearing, direction, and reload behavior against known rows.
- [ ] **23. Forms and feedback.** Check validation, Cancel, unsaved-change prompts, success, error, and retry. Verify that messages match the underlying result.
- [x] **24. Keyboard and resize.** Complete representative tasks by keyboard. Resize and zoom with a menu or layer open and verify focused items and primary actions remain reachable.

## 25–34 · Playbook

- [x] **25. Search.** Verify play name, field and tag queries, shortcut focus, clear, highlights, pagination, and recovery from no results.
- [ ] **26. Filters.** Combine formation, base play, personnel, motion, protection, tempo, media, Game Plan, JV, Scout, and week filters. Verify rows and active indicators.
- [x] **27. Columns and sorting.** Toggle columns, sort from headers, apply two-key sorts, and verify saved options and horizontal alignment.
- [ ] **28. Selection and row actions.** Exercise row menus, visible-row selection, and bulk actions. Verify the target of open, edit, duplicate, delete, copy, and send.
- [ ] **29. Play editor.** Create and edit, use Save and Add Another and Previous/Next, then close with dirty values. Verify the intended play after reload.
- [ ] **30. Fields and variants.** Exercise roster and responsibility pickers, personnel overrides, Opposite/Same As, inherited fields, and reset.
- [ ] **31. Collections.** Save, load, rename, share, and remove a collection. Verify membership and order with active filters and after reload.
- [ ] **32. Reports.** Open Data Health, Balance, Situations, Touches, Constraints, and Identity. Compare counts, drill-downs, and empty states with fixtures.
- [ ] **33. Cleanup.** Check field, category, relationship, media, and responsibility cleanup. Compare preview scope and count, cancel, then apply to known records.
- [ ] **34. CSV and handoffs.** Exercise valid and invalid import, preview/rejected rows, and CSV round trip. Verify exact filtered sets sent to Script and Call Sheet.

## 35–43 · Practice Script

- [ ] **35. Workbench.** Edit name and date, switch Grid/Timeline, and open Scripts, Packet, and Workspace Tools. Verify the working script stays in context.
- [ ] **36. Available plays.** Use search, advanced filters, selection, Add Selected, and Add All. Verify counts, target period, and filter behavior after insertion.
- [ ] **37. Periods.** Create, rename, duplicate, reorder, jump to, and delete periods. Insert a template and verify rows and settings move with the period.
- [ ] **38. Rep editing.** Edit calls, defense, assignments, notes, and readiness where offered. Verify the intended row through navigation, filters, and reload.
- [ ] **39. Row and bulk operations.** Exercise selection, drag, sort, duplicate, move, delete, Undo, and Redo. Verify period boundaries and row order.
- [ ] **40. Formatting.** Check fields, density, shift and motion styles, wristband numbers, and per-period protection. Compare rows, presentation, and print.
- [ ] **41. Saves and templates.** Save current, duplicate, load, rename, archive, restore, and manage templates. Verify artifact identity and retry after failure.
- [ ] **42. Media and practice delivery.** Open diagrams, clips, and discussion. Enter and exit presentation. Verify player publishing and homework entry points.
- [ ] **43. Handoffs.** Send a script or selected period to Game Plan, Call Sheet, Wristband, and Bulletin Board where offered. Verify membership, order, identity, and formatting.

## 44–51 · Wristband

- [ ] **44. Format and card navigation.** Start Classic and Player formats, switch between them, change columns or zoom where offered, and verify active card and preview.
- [ ] **45. Card management.** Add, rename, duplicate, reorder, and remove cards. Verify numbering and cell contents after save and reload.
- [ ] **46. Library and fill.** Test search, filters, favorites, recent plays, Auto-Fill, Smart Fill, and duplicate prevention with empty, partial, and full cards.
- [ ] **47. Cell editor.** Open by mouse, keyboard, and context menu. Add, replace, clear, and select related plays or variants. Verify exact cell and cancel behavior.
- [ ] **48. Cell and bulk operations.** Check selection, copy/paste, swap, merge, move, find/replace, Undo, and Redo. Confirm ordering and which settings follow cells.
- [ ] **49. Formatters.** Verify fields, component order, uppercase, no-vowels options, Under markers, write-ins, shift and motion styles, and line-call-only. Compare cell overrides with card-wide settings.
- [ ] **50. Appearance.** Verify font adjustment, number style, header and card colors, column colors, logo, and reset on filled and empty previews.
- [ ] **51. Saves and source links.** Test templates, Save As, load, create from Script or Game Plan, reconcile, and send to Call Sheet. Compare membership and linked numbers.

## 52–59 · Call Sheet

- [x] **52. Views and scopes.** Switch Full Sheet Front, Back, Personnel, and Index Card faces. Change orientation with pending edits and verify draft continuity.
- [x] **53. Play picker.** Search, combine and clear filters, choose a variant, and add to a category. Verify duplicates and stale targets get clear feedback.
- [x] **54. Categories.** Add, rename, color, collapse, reorder, and delete. Verify targets, notes, dividers, spacers, and paired hashes.
- [x] **55. Layout and row actions.** Test Smart Layout, manual reorder, reset, category sort, row menus, and history where offered. Compare each face’s order and membership.
- [x] **56. Display and formatting.** Exercise display presets, full-call styling, widths or wrapping, and row overrides. Verify changing personnel and display preserves pending notes.
- [x] **57. Save safety.** Load a template or saved sheet, update the current sheet, create a copy, and switch drafts. Verify destination, source contents, and recovery on failure.
- [x] **58. Index Card editor.** Edit both 4×6 faces, inspect fit, compare source and local notes, and save, reopen, or remove a card from the library.
- [x] **59. Sideline tools.** Exercise Game Plan drawer, Load Wristband, Scouting Intel, Stats, Not on Sheet, Constraints, and Sideline View against a known plan.

## 60–67 · Game Plan and Dashboard

- [x] **60. Library.** Test search, formation and advanced filters, matchup chips, visible selection, clear, counts, and adding selected plays to the chosen box.
- [x] **61. Board structure.** Add, rename, hide, collapse, reorder, clear, and remove boxes. Verify notes, targets, and matching rules after reload.
- [x] **62. Play chips.** Move by drag and menu. Exercise remove, flags, variants, and single-box or all-box sort. Verify order, counts, and destination.
- [x] **63. Smart tools and analysis.** Exercise Smart Builder, suggested fill, scenarios, health, touches, coverage, matchup analysis, and constraints against known data.
- [x] **64. Plans.** Test Save, Save As, load, compare, rename, delete, snapshots, and templates. Verify the active board and copies after reload.
- [x] **65. Handoffs.** Preview and send to Script, Call Sheet, Index Cards, or Wristband. Check destination, box order, selected membership, and duplicates.
- [x] **66. Dashboard and schedule.** Search and select an opponent, add or remove games, activate a game, and edit week notes. Check opponent, week, and summary agree.
- [ ] **67. Game Week tasks.** Start, resume, duplicate, archive, and restore a week. Confirm artifact links open the selected week’s work.

## 68–73 · Opponent Scout and Utilities

- [x] **68. Scout opponents.** Create, rename, activate, and remove. Navigate Overview, Film Log, and Stats with empty and populated data.
- [x] **69. Film charting.** Complete wizard and rapid entry. Test Back, Next, Skip, edit, duplicate, delete, Undo, Redo, and templates.
- [x] **70. Film Log.** Combine search and filters, change columns, sort, group by game, select visible, and bulk edit. Verify known rows and totals.
- [x] **71. Scout reports and handoffs.** Check recommendations sent to Game Plan, Script, Call Sheet, and Playbook. Verify archive, presentation, print, and CSV/JSON round trips.
- [x] **72. Installation and Identity.** Exercise search, categories, installed state, bulk install, reorder, readiness, templates, Identity cards, Vision, and print.
- [x] **73. Offense Builder.** Search plays, concepts, and formations. Check type and Rated Only filters, detail, ratings, recommendations, reload, and CSV.

## 74–84 · Media, player study, and team communication

- [x] **74. Signals.** Browse categories and components, review coverage, upload and preview a clip, edit details, play it, and verify replacement or removal.
- [x] **75. Play media.** Open diagrams, clips, and tutorials from supported routes. Check first load, playback, missing media, failure and retry, and return to the originating item.
- [x] **76. Presentation.** Exercise previous/next, shortcuts, fullscreen, overlays, drawing tools, and exit. Verify the same play or practice context remains selected.
- [x] **77. Player workspace.** Verify Home, published practice, Playbook filters, Signals, refresh, Ready, and unavailable or unpublished content.
- [x] **78. Quiz and homework.** Exercise source and mode, feedback, resume, submission, Week and Season leaderboards, online verification, private homework, and coach setup and repair.
- [x] **79. Bulletin Board browsing.** Test feed filters, search, exact reply results, saved posts, pinning, refresh, and copied links through sign-in.
- [x] **80. Bulletin Board formatting.** Use bold, italic, lists, links, and mentions. Add or remove attachments and compare composer, preview, published post, and reopened editor.
- [ ] **81. Post lifecycle.** Exercise audience, drafts, publish, schedule, reschedule, conflict, withdraw, restore, and reminders with test accounts.
- [ ] **82. Replies and participation.** Exercise nested replies, reactions, moderation, RSVP, acknowledgment, polls, and play-review progress in staff and player roles.
- [ ] **83. Calendar.** Test month navigation, Today, date picker, agenda expansion, event create/edit/cancel, subscriptions, refresh, and retry.
- [ ] **84. Notifications and questions.** Open Notifications, My Questions, coach Inbox, and discussion. Verify unread counts, filters, exact links, replies, resolve, privacy, and offline pending actions.

## 85–92 · Settings, accounts, and recovery

- [x] **85. Identity and portal.** Edit team identity, welcome, logo, accent, MOTD, and announcements. Compare previews, saved values, and the player view.
- [x] **86. Roster.** Add, edit, remove, paste, import, and filter. Verify account linking, missing positions, and homework tags.
- [ ] **87. Personnel and depth.** Manage packages, sub packages, assignment labels, starters, and depth order. Reopen workbench pickers and check the changes.
- [x] **88. Player Accounts and Coach Access.** Invite, copy or resend, link, enable or disable, and change grants. Verify resulting access from the recipient account.
- [ ] **89. Backup and restore.** Inspect a downloaded backup. Try invalid input, preview, cancel, apply in a disposable workspace, and verify rollback and recovered contents.
- [ ] **90. Recovery Center and seasons.** Review blocked drafts and held media, reopen a season plan, and preview archived plays, diagrams, and videos. Verify season and import scope.
- [ ] **91. Sync and release.** Verify queued, saving, offline, conflict, retry, and complete states. Confirm the exact release and missing-media feedback in a second player session.
- [ ] **92. Second tab and updates.** Exercise second-tab admission and writer handoff, offline reopen, and service-worker update with a pending draft.

## 93–100 · Print, end-to-end verification, and sign-off

- [ ] **93. Print Studio.** Open each artifact route. Verify branding, density, columns, Apply Presets, Copy Name, and empty-data guidance.
- [x] **94. Playbook print.** Verify the separate drawer, filtered scope, fields, sort, long calls, and actual output.
- [x] **95. Practice packet.** Inspect a generated packet for period order, page breaks, header/footer, wristband numbers, and per-period formatting.
- [x] **96. Wristband output.** Inspect actual print or PDF for Classic and Player formats. Verify stock dimensions, copy count, card order, legibility, and preview agreement.
- [ ] **97. Call Sheet and Game Plan output.** Inspect paper sizes, orientation, margins, columns, wrapping, board print, 4×6 faces, duplex alignment where offered, and the return from print or cancel.
- [ ] **98. Downloads and clipboard.** Open available CSV, JSON, PDF, and text exports. Verify filenames, quoting, special characters, content, selected scope, and row counts.
- [ ] **99. Full coaching workflow.** Take a known play from Playbook through Script, Wristband, Game Plan, Call Sheet, print, and player release. Track play identity, personnel, call text, order, and wristband numbers.
- [ ] **100. Reconcile and retest.** Account for each inventory entry. Retest fixes in the original environment and attach before/after evidence. Add coverage for reproduced regressions where existing tests would miss them.

## Audit log

Use the log for scope, evidence, and confirmed defects. Prioritize data loss, wrong-target edits, permissions, and blocked coaching workflows before visual polish. An open defect needs the shortest reproduction, expected result, actual result, severity, and screenshot or trace. A release gate pass and a completed audit measure different things.

| Build | Point or scope | Result and evidence |
| --- | --- | --- |
| `3ee46439` | 04, 06 · Static baseline | Surface inventory contract passed for 123 named surfaces and nine workbench toolbars. Static UI audit reported zero strict findings. `npm run check:quick` passed all three jobs. |
| `3ee46439` | 02, 03, 18 · Dense desktop baseline | Chromium visited 128 role/viewport/tab combinations with 500 seeded plays. No failed tab switches, blank panels, document horizontal overflow, or captured page errors. The report contains 97 warnings for surfaces with controls below the runner’s touch target threshold. Report in `.gate-artifacts/desktop-audit/stress/`. |
| `3ee46439` | 10–12, 18–21 · Shell baseline | 23 passed and 7 phone-specific checks skipped in Chromium desktop across the [tab](tests/specs/01-tabs.spec.js) and [header and toolbar](tests/specs/06-headers-toolbars.spec.js) specs. |
| `3ee46439` | 60, 66, 68–73, 79–83 · Selected feature checks | Seven targeted Chromium tests passed and four skipped for fixture prerequisites. Direct pointer checks confirmed Game Plan filter and add to Holding, plus Offense Builder rating, filter, and persistence. |
| `v2123` | 04, 07, 93 · Desktop snapshots and Print Studio | Captured 21 screenshots across Chromium 149 and desktop WebKit 26.5, with 1,237 rendered control occurrences in the initial inventory. Chromium checked five artifact cards, empty-data guidance, preset changes, the actual copied filename, and close behavior. WebKit checked card rendering and Escape. Screenshots and control list in `.gate-artifacts/desktop-audit/inventory/`. |
| `v2123` | 06, 100 · First fix batch retest | All three quick-check jobs and six focused Chromium tests passed. The browser report is in `.gate-artifacts/desktop-audit/batch-one/`. |
| `v2124` | 06, 100 · Second fix batch retest | All three quick-check jobs and five focused Chromium regressions passed. The [Scout](tests/specs/02-scout.spec.js), [Playbook](tests/specs/11-playbook-tablet-drawers.spec.js), [Call Sheet](tests/specs/34-formatting-and-callsheet-switch.spec.js), and [Game Plan](tests/specs/45-gameplan-library-filters.spec.js) tests cover the four findings. The browser report is in `.gate-artifacts/desktop-audit/batch-two/`. |
| `v2124` | 03, 08, 19–20, 24, 60, 66, 68 · Native Safari spot checks | Safari 27.2 opened About and Terms, returned focus after Playbook Filters and Data dismissal, restored focus from Call Sheet Display & Format, preserved an applied Game Plan filter after outside click and Escape, and displayed Scout’s Active badge after a Dashboard change without reload. Used a private window and a disposable local fixture. |
| `v2124`–`v2127` | 03 · Firefox | The cached Playwright build failed to start. Signed Firefox 162 launched and stopped at its first-run Terms of Use agreement. Firefox verification remains open. |
| `v2125` | 19–20, 26–27, 36, 44, 46, 53, 56, 66, 68, 94, 96–97 · Desktop controls and print | Focused Chromium and desktop WebKit checks covered filter inputs, selection, saved layouts, prompts, and picker counts. Native Safari 27.2 and Chromium PDFs contained all 170 filtered Playbook calls and the complete long alert. The Chromium Call Sheet PDF contained both Legal landscape faces in order with their complete wrapped calls. PDFs and full-size page renders are in `.gate-artifacts/desktop-audit/batch-three-print/`. |
| `v2125` | 79–81, 83 · Bulletin Board and Calendar | Five focused Chromium checks covered scheduling and canceling a post, draft replacement from a template, edit conflict, editing from Calendar, and keyboard date navigation. Report in `.gate-artifacts/desktop-audit/batch-three-secondary/communications/`. |
| `v2125` | 06, 100 · Third fix batch retest | Thirteen focused Chromium checks passed. Reports in `.gate-artifacts/desktop-audit/batch-three/` and `.gate-artifacts/desktop-audit/batch-three-density/`. |
| `v2126` | 53, 59 · Call Sheet picker source switch | Retested Playbook → unloaded wristband → Playbook → linked wristband. The count clears when the source is empty and recalculates when a source has rows. The active filter stays checked and linked calls show the correct wristband number. Six Chromium, two desktop WebKit, and two iPad WebKit checks passed. Evidence in `.gate-artifacts/desktop-audit/batch-four-picker/`. |
| `v2126` | 19–20, 31 · Saved Collections keyboard flow | Retested opening from Playbook Filters, canceling a delete by button and Escape, returning focus to Delete, dismissing Collections with Filters still open, and then dismissing Filters. Verified by pointer and keyboard in Chromium and desktop WebKit. Evidence in `.gate-artifacts/desktop-audit/batch-four-collections/`. |
| `v2126` | 94 · Playbook print density | Native Safari saved all 170 filtered calls in two columns on two Letter pages, including the full alert. Chromium printed 171 calls on two Letter pages and kept the final unpaired call. The output now reads across each row in numerical order. See `.gate-artifacts/desktop-audit/batch-four-native/` and `.gate-artifacts/desktop-audit/batch-four-print/`. |
| `v2126` | 20, 95 · Practice Packet preview and print | Printed a 10-call, two-period fixture to Legal landscape PDF in Chromium. The 8-per-page job used three pages with detailed tables and diagram groups of 8 and 2. The 4-per-page job used four pages with groups of 4, 4, and 2. Both retained the final alert on the diagram card and applied period protection and wristband number options. Desktop WebKit verified both previews, print layout, and Escape through setup and preview. Evidence in `.gate-artifacts/desktop-audit/batch-four-script-packet/`. |
| `v2126` | 06, 100 · Fourth fix batch retest | Quick checks and twelve focused Chromium checks passed. See `.gate-artifacts/desktop-audit/batch-four/` and `.gate-artifacts/desktop-audit/batch-four-packet-final/`. |
| `v2127` | 03, 07, 10–12, 16–18, 24 · Desktop zoom and navigation | Nine Chromium admin geometry scenarios sampled light and dark, desktop widths and short viewports, and 125% and 200% browser zoom. Verified 13 pointer-selectable destinations, arrow navigation and reload, and Playbook and Wristband searches. Checked coach, managed coach, and player navigation with disposable roles. Desktop WebKit verified compact menu geometry at equivalent CSS viewport sizes. Evidence in `.gate-artifacts/desktop-audit/batch-five-zoom/`. |
| `v2127` | 85–88 · Team Settings | Chromium and desktop WebKit covered team name across reload, manual entry, paste, CSV, missing-position filtering, roster rename, package and sub-package rename, and Player Accounts drawer focus and Escape. Account writes and cross-workbench application of all package choices remain open. Evidence in `.gate-artifacts/desktop-audit/batch-five-team-settings/`. |
| `v2127` | 95 · Dense Script Packet | An eight-per-page Letter fixture with ten calls, a call around 1,150 characters, its diagram, and full coaching detail preserved the call, alert, and diagram on a labeled expanded sheet. Ordinary cards kept their chosen density and script order. Verified in the Chromium PDF and desktop WebKit preview and print layout. Evidence in `.gate-artifacts/desktop-audit/batch-five-script-packet/`. |
| `v2127` | 97 · Game Plan board print | The baseline Legal landscape PDF ignored One bucket per page and clipped the long call. Fixed Chromium and native Safari PDFs kept three buckets and 30 filtered calls, including the long alert. The column job used one page and the bucket job used three, in board order. Native Safari required selecting Legal landscape again in its system print dialog. Evidence in `.gate-artifacts/desktop-audit/batch-five-gameplan/`. |
| `v2127` | 06, 100 · Fifth fix batch retest | Quick checks and thirteen focused Chromium tests passed. Two print geometry tests passed in desktop WebKit and skip before login in both iPad orientations. Reports in `.gate-artifacts/desktop-audit/batch-five/`, `batch-five-webkit-setup/`, and `batch-five-webkit-skip/`. |
| `v2127` | 94–95 · Checklist sign-off | Playbook drawer, filters, fields, descending sort, wrapped calls, and two-page output are covered by the [print spec](tests/specs/26-playbook-print-layer.spec.js) and the native Safari PDF in `.gate-artifacts/desktop-audit/batch-four-native/`. Packet period order, page breaks, headers, footers, wristband numbers, and period-specific formatting are covered by the [formatting spec](tests/specs/34-formatting-and-callsheet-switch.spec.js) and the 4-up, 8-up, and expanded-page PDFs from batches four and five. Firefox remains tracked under point 03. |
| `v2128` | 11 · Navigation sign-off | Chromium and desktop WebKit exercised all nine primary destinations, five More destinations, and three utility actions at 1440×900 with admin and coach fixtures. Verified selected state, arrow keys, focus return, saved-tab reload, history navigation, and coach, managed-coach, and player access to the manifest shortcuts. A fresh workspace kept the Call Sheet shortcut through its first CSV import in Chromium. See the [tab spec](tests/specs/01-tabs.spec.js) and `.gate-artifacts/desktop-audit/batch-six-navigation/`. |
| `v2128` | 13 · Command palette sign-off | Chromium 149 and desktop WebKit 26.5 verified direct and compact buttons, the keyboard shortcut, empty results, matching plays and commands, arrow selection, Enter to open the chosen result, and Escape returning focus to the original control. See the [desktop search spec](tests/specs/48-playbook-search.spec.js) and `.gate-artifacts/desktop-audit/batch-six-command/`. |
| `v2128` | 24 · Keyboard and resize sign-off | In Chromium 149, Header More remained open when browser zoom changed from 125% to 200%. The last action stayed focused and visible. ArrowDown and Enter opened Search, then Escape returned focus to More. Combined with the keyboard drawer and resize regressions, this covers the representative path. Evidence in `.gate-artifacts/desktop-audit/batch-six-compact-header/zoom-open-menu.json`. |
| `v2128` | 25, 27 · Playbook search, columns, and sorting sign-off | Chromium 149 and desktop WebKit 26.5 at 1280×800 verified shortcut focus, name, formation, and tag matches, punctuation, highlights, next and previous pages, and Clear from an empty result. A separate four-play fixture covered column toggles, both header sort directions, formation ascending with play descending, and reload. Header and cell geometry stayed aligned during horizontal wheel scroll. See `.gate-artifacts/desktop-audit/batch-six-playbook/` and the [desktop search spec](tests/specs/48-playbook-search.spec.js). |
| `v2128` | 86 · Roster sign-off | Chromium 149 and desktop WebKit 26.5 verified manual add, keyboard edit, paste, CSV import, all six filter choices, visible # tags and jersey numbers, missing-position repair, homework-tag deduplication, mocked account link and unlink, exact removal, and reload. Remove cleared the intended player and that player’s assignments. The isolated mock account remained available. See the [roster spec](tests/specs/47-desktop-team-settings.spec.js) and `.gate-artifacts/desktop-audit/batch-six-roster/`. |
| `v2128` | 06, 100 · Sixth fix batch retest | Quick checks and 24 focused Chromium tests passed for navigation, header and keyboard focus, Playbook search and columns, Game Plan filters, and Team Settings. Reports in `.gate-artifacts/desktop-audit/batch-six-final/` and `.gate-artifacts/desktop-audit/batch-six-{quick,focused}.log`. |
| `v2129` | 12 · Header and overflow sign-off | Chromium 149 and desktop WebKit 26.5 exercised admin, coach, and player header actions at 1280px and in compact modes. Opened Search, Print, Players, Help, Account Security, and Notifications. Toggled Vision and Theme, confirmed Refresh and Settings Back preserved the intended state, and verified Log Out returned HTTP 401 from the local session endpoint. Personal player Account Security now opens by pointer from More at 720px. Checked long admin account geometry and keyboard access across the 769px and 1024px boundaries. See the [header spec](tests/specs/06-headers-toolbars.spec.js) and `.gate-artifacts/desktop-audit/batch-seven-header/`. |
| `v2129` | 16, 18 · Playbook resize retest | In Chromium 149 and desktop WebKit 26.5, scrolling at 590×310, focusing Search with `/`, and resizing back to 769×600 kept Search focused and all 40 rows visible in light and dark themes. A wheel scroll moved the table pane 380px while the document stayed still. Checked iPad portrait, iPad landscape, and WebKit iPhone Playbook paths separately. See the [resize regression](tests/specs/48-playbook-search.spec.js) and `.gate-artifacts/desktop-audit/batch-seven-playbook-resize/`. |
| `v2129` | 53 · Call Sheet play picker sign-off | Chromium 149 and desktop WebKit 26.5 verified search, combined filters and sort, empty results and Clear, exact category and hash placement, and the placed cell’s Approved Personnel chooser. Both copies of the alternate personnel version showed the duplicate badge, and picker chips named both locations. A stale picker target showed a warning and preserved the replacement sheet after reload. See the [Call Sheet spec](tests/specs/36-callsheet-save-safety.spec.js) and `.gate-artifacts/desktop-audit/batch-seven-callsheet-picker/`. |
| `v2129` | 85 · Identity and portal sign-off | Chromium and desktop WebKit verified team name in the header and Print Studio, welcome, logo, accent and Home note, and announcement cancel, send and read. Two fixture releases applied custom branding and then reset it in a separate player session. Verified invalid URL and failed-save handling, and welcome and logo inputs reduced from 160px to 30px at 1280×800. See the [settings spec](tests/specs/47-desktop-team-settings.spec.js) and `.gate-artifacts/desktop-audit/batch-seven-identity/`. |
| `v2129` | 96 · Wristband output sign-off | Inspected nine pages from five Chromium PDF jobs covering Classic standard, wide and direct stock, and Player standard and four-position flags. Verified stock dimensions, copy counts, card order, complete calls and rules, and preview agreement. The direct-stock artwork now fills its 432×288pt page and wide stock has clean margins. Desktop WebKit covered preview typography. See the [wristband spec](tests/specs/39-wristband-cell-display.spec.js) and `.gate-artifacts/desktop-audit/batch-seven-wristband-print/live-after/`. |
| `v2129` | 06, 100 · Seventh fix batch retest | Twenty-three focused desktop checks and four iPad header checks passed. The recurring Call Sheet Retry regression waits for the replacement toast to finish appearing before clicking, then still checks immediate save state and persistence after reload. It passed three times in each iPad orientation. Reports in `.gate-artifacts/desktop-audit/batch-seven-final/`, `batch-seven-header/tablet-final/`, and `batch-seven-retry-ipad/`. |
| `v2130` | 08 · Sign-in sign-off | At 1440×900, Chromium 149 and desktop WebKit 26.5 verified password reveal by pointer and hide by Space, invalid credentials by click and Enter, and the cleared and refocused password field. A held request displayed its pending state and accepted only one submission. Enter retry opened Player Home with staff Call Sheet hidden, while mouse sign-in opened the requested coach Call Sheet. Rejected credentials used a strict local auth fixture on a disposable origin. See `.gate-artifacts/desktop-audit/batch-eight-sign-in/sign-in-results.json`. |
| `v2130` | 57 · Call Sheet save safety sign-off | At 1440×900, Chromium 149 and desktop WebKit 26.5 loaded the Standard template, updated a named working sheet, saved a separate copy, switched both ways, and verified exact names, identities, calls and notes after reload. A failed notes write blocked switching and kept Retry available. Named saves are the supported switching path. See the [save safety spec](tests/specs/36-callsheet-save-safety.spec.js) and `.gate-artifacts/desktop-audit/batch-eight-callsheet-save/`. |
| `v2130` | 88 · Player Accounts and Coach Access sign-off | Chromium and desktop WebKit verified invite, clipboard copy and fallback, resend, acceptance, manual and auto-link, and disable cancel and confirm. A separate player signed in immediately after re-enable, while the earlier session remained revoked. The Coach Access tests verified a manual invitation surviving a failed list refresh and adding and revoking Quiz and Player Accounts from a separate coach session. Print Studio is reserved for the staff workspace. See the [coach spec](tests/specs/49-desktop-coach-access.spec.js), [player spec](tests/specs/50-desktop-player-accounts.spec.js), and `.gate-artifacts/desktop-audit/batch-eight-player-accounts/`. |
| `v2130` | 97 · Print retest | Inspected 29 Chromium PDF pages across Letter and Tabloid jobs, portrait and landscape, alternate margins and columns, the Call Sheet Personnel face, and both Index Card builders. All 16 tested 4×6 faces used 288×432pt and matching artwork bounds. Game Plan printed both faces of both cards and the following Call Sheet returned to Letter. See `.gate-artifacts/desktop-audit/batch-eight-print/after/`. Native Cancel, physical feed registration, and Game Plan one-page wrapping remain open. |
| `v2130` | 06, 100 · Eighth fix batch retest | Quick checks, 15 focused Chromium checks, and three desktop WebKit account checks passed. The Call Sheet and account workbench regressions also passed in both iPad orientations. The same-second session contract verifies fresh login after re-enable and grant changes with the previous session revoked. Reports in `.gate-artifacts/desktop-audit/batch-eight-final/` and `batch-eight-desktop-webkit/`. |
| `v2131` | 09 · Account lifecycle sign-off | Chromium and desktop WebKit at 1280×800 verified reset from both sign-in forms, generic known and unknown account responses, password mismatch, one-time links, and confirmation followed by login. Account Security replaced the current session and revoked the second device. An expired session and a separate logout each returned HTTP 401 and allowed sign-in back to the authorized Playbook link. The previous invite and password setup check covers the first-time path. Mail stayed within the loopback fixture. See the [account lifecycle spec](tests/specs/52-desktop-account-lifecycle.spec.js) and `.gate-artifacts/desktop-audit/batch-nine-accounts/`. |
| `v2131` | 54 · Call Sheet categories sign-off | Chromium and desktop WebKit at 1440×900 verified category creation, rename, color, target validation and notes, labeled dividers, spacers, exact hash placement, sequence mode, Front and Back moves, reorder, and collapse after reload. Cancel kept the category and confirm removed only the chosen category. Recreating its name started with two hash columns. See the [Call Sheet spec](tests/specs/36-callsheet-save-safety.spec.js) and `.gate-artifacts/desktop-audit/batch-nine-category/`. |
| `v2131` | 56 · Call Sheet display and formatting sign-off | Chromium and desktop WebKit at 1280×800 verified preset deletion after a list reorder and failed write, focus on the surviving row, and focus return to Preset. Full calls wrapped within paired hashes and gained width in sequence mode. The full-call override, alternate personnel, red shift and motion treatments, line call, and saved note remained visible as appropriate after applying global One Word and reloading. The formatter kept the pending note during edits and prompted before leaving it. See the [display spec](tests/specs/51-desktop-callsheet-display.spec.js) and `.gate-artifacts/desktop-audit/batch-nine-display/`. |
| `v2131` | 97 · Game Plan one-page retest | The 16-call Letter portrait job fit on one page with its long call intact. The 54-call job offered readable pages before printing and preserved all calls, the selected five columns, and category order across three Chromium PDF pages. Back to settings retained the print options and did not open native print. Desktop WebKit print media confirmed both layouts and call counts. See the [Game Plan print spec](tests/specs/19-gameplan-index-print-modal.spec.js) and `.gate-artifacts/desktop-audit/batch-nine-gameplan-print/`. |
| `v2131` | 06, 100 · Ninth fix batch retest | Quick smoke, global audit and contracts passed. Targeted browser runs covered Call Sheet formatting and category actions, password recovery, and Game Plan printing. Category actions also passed in both iPad orientations. |
| `v2132` | 52 · Call Sheet views and scopes sign-off | Chromium and desktop WebKit at 1440×900 verified exact Front and Back calls, deduplicated Personnel calls, both Index Card faces, and return to the prior Full Sheet page and orientation. A dirty note stayed in the formatter during attempted switches. An injected write failure retained the note across orientation and page changes, and Retry preserved it through reload. See the [views spec](tests/specs/53-desktop-callsheet-views.spec.js) and `.gate-artifacts/desktop-audit/batch-ten-callsheet-views/`. |
| `v2132` | 55 · Call Sheet layout and row actions sign-off | Chromium and desktop WebKit at 1440×900 verified Smart Layout on both faces, drag, nudge and keyboard reorder, reset and cancel, all three sort scopes, and paired or independent hash sorting. Copy destinations matched the category’s current face. Swap, move, remove, undo and redo preserved expected order and membership through reload. The Reorder footer remained visible while the long category list scrolled. See the [layout spec](tests/specs/54-desktop-callsheet-layout.spec.js) and `.gate-artifacts/desktop-audit/batch-ten-callsheet-layout/`. |
| `v2132` | 58 · Call Sheet Index Card editor sign-off | Chromium and desktop WebKit at 1440×900 verified both editor and preview faces, live source notes, card-only write-ins, and fit reporting from sparse to over capacity. The warning stayed visible while scrolling to the add control. Save and load preserved the intended card and working copies. Delete defaulted to Cancel and removed only the library entry after confirmation. See the [Index Card spec](tests/specs/55-desktop-callsheet-index.spec.js) and `.gate-artifacts/desktop-audit/batch-ten-callsheet-index/`. |
| `v2132` | 59 · Call Sheet sideline tools sign-off | Chromium and desktop WebKit at 1440×900 verified drawer scope, search, filters, usage sort, routing cancel and confirm, and drag to the right hash. Verified saved Wristband linking and numbers after reload, Scouting Intel with and without an opponent, Stats, all four Not On Sheet sources, and Constraints details by keyboard. Sideline View kept calls and dividers visible and Edit View restored the row tools. See the [sideline spec](tests/specs/56-desktop-callsheet-sideline.spec.js) and `.gate-artifacts/desktop-audit/batch-ten-callsheet-sideline/`. |
| `v2132` | 06, 100 · Tenth fix batch retest | Quick smoke, global audit, and contracts passed. The 13 desktop cases passed in each engine. Focused iPad checks covered orientation, the card library, reorder, sorting, wristband import, and Constraints. See `.gate-artifacts/desktop-audit/batch-ten-chromium/`, `batch-ten-webkit-verified/`, and `batch-ten-ipad-verified/`. |
| `v2133` | 60 · Game Plan library sign-off | Chromium and desktop WebKit at 1440×900 verified search, formation and personnel, advanced fields, Man, Bear, and Okie filters, an empty result, and visible selection and reset. Results and Add Selected stayed visible with advanced filters open. The box picker used current labels and placed the selected calls in the requested bucket. A replaced board rejected the old picker. See the [library spec](tests/specs/57-desktop-gameplan-library.spec.js) and `.gate-artifacts/desktop-audit/batch-eleven-gameplan-library/`. |
| `v2133` | 61 · Game Plan board structure sign-off | Chromium and desktop WebKit at 1440×900 verified add, rename, hide and restore, collapse and expand, reorder with identical names, and clear or delete with cancel and confirm. Notes, targets, matching rules, order, and membership survived reload. Recreating a deleted name started with clean settings. Clear and Delete preserved replacement and other-opponent boards. See the [board structure spec](tests/specs/58-desktop-gameplan-structure.spec.js) and `.gate-artifacts/desktop-audit/batch-eleven-gameplan-structure/`. |
| `v2133` | 62 · Game Plan play chips sign-off | Chromium and desktop WebKit at 1440×900 verified drag and menu moves, exact approved variant duplication, duplicate handling, wristband and JV flags, local personnel labels, removal, and reload. A pending move followed the selected variant when the row changed position. Sort used displayed personnel and call text, and Sort All covered hidden buckets. Keyboard and pointer menus returned focus on Escape. See the [play chips spec](tests/specs/59-desktop-gameplan-chips.spec.js) and `.gate-artifacts/desktop-audit/batch-eleven-gameplan-chips/`. |
| `v2133` | 63 · Game Plan smart tools and analysis sign-off | Chromium and desktop WebKit at 1440×900 verified Smart Builder added the selected call to Openers and retained it on reload. Suggest honored its destination and rejected a choice after an opponent switch. Red Zone showed both ranges in the library and on the board, and the position-only Touch Tracker tile spotlighted its call. Known fixtures verified Health, Variety, the reordered Coverage Matrix, opponent pressure, and the separately labeled Call Sheet Constraints report. See the [smart tools spec](tests/specs/60-desktop-gameplan-smart.spec.js) and `.gate-artifacts/desktop-audit/batch-eleven-gameplan-smart/`. |
| `v2133` | 06, 100 · Eleventh fix batch retest | Quick smoke, globals, and contracts passed. All 14 desktop cases passed in Chromium and desktop WebKit. Focused phone and iPad runs covered bulk selection, reorder, Game Plan dialogs, and the Coverage and Touch Tracker summaries. See `.gate-artifacts/desktop-audit/batch-eleven-chromium-final/`, `batch-eleven-webkit-final/`, and `batch-eleven-picker-phone/`. |
| `v2134` | 64 · Game Plan saves and templates sign-off | Chromium and desktop WebKit at 1440×900 verified Save, Save As, Update, load, compare, rename, and delete through Plans Center. The active board and distinct snapshots persisted through reload. Compare used stored call text, approved personnel, and current bucket labels. Structure-only, include-plays, and built-in templates applied with the expected calls. Pending loads preserved a replacement board. See the [Plans spec](tests/specs/61-desktop-gameplan-plans.spec.js) and `.gate-artifacts/desktop-audit/batch-twelve-gameplan-plans/`. |
| `v2134` | 65 · Game Plan handoffs sign-off | Chromium and desktop WebKit verified Script, Call Sheet, Index Card, and Wristband previews and the resulting calls. Whole-plan Script honored board order and skipped existing calls. The box transfers used the chosen calls. Call Sheet order matched preview, Index Cards kept board order within each situation, and Wristband previews reported repeats. Cancel preserved the destination, and changed source or destination data invalidated pending transfers. See the [handoff spec](tests/specs/62-desktop-gameplan-handoffs.spec.js) and `.gate-artifacts/desktop-audit/batch-twelve-gameplan-handoffs/`. |
| `v2134` | 66 · Dashboard and schedule sign-off | Chromium and desktop WebKit at 1440×900 verified search and empty results, opponent selection and clearing, the Stay option and opponent reordering, and consistent week labels and notes through reload. Add and Remove offered Cancel, and activation kept focus and matched the opponent and week despite differences in capitalization. The date and location followed the active row. A pending removal preserved a replacement schedule. See the [Dashboard spec](tests/specs/64-desktop-dashboard-schedule.spec.js) and `.gate-artifacts/desktop-audit/batch-twelve-dashboard/`. |
| `v2134` | 67 · Game Week tasks partial | Chromium and desktop WebKit at 1440×900 verified Start New Week, Resume, Duplicate, Archive, Restore, cancel paths, and stable opponent selection after the Scout list reordered. The context bar and notes survived reload. Game Plan and Scouting opened the intended opponent’s work. The Script, Wristband, and Call Sheet links opened their current shared drafts. See the [Game Week spec](tests/specs/63-desktop-gameweek-tasks.spec.js) and `.gate-artifacts/desktop-audit/batch-twelve-gameweek-tasks/`. |
| `v2134` | 06, 100 · Twelfth fix batch retest | Quick smoke, globals, and contracts passed. All 14 focused desktop cases passed in Chromium and desktop WebKit. The active opponent badge was inspected in light and dark themes. The landscape iPad Dashboard check covered the current snapshot buttons at 1024px and 1366px, and the desktop Scout check verified that the Active badge follows Dashboard selection. See `.gate-artifacts/desktop-audit/batch-twelve-chromium/`, `batch-twelve-webkit/`, and `batch-twelve-ipad-final/`. |
| `v2135` | 68 · Scout opponents sign-off | Chromium and desktop WebKit at 1440×900 verified create, rename, activation, removal, cancellation, and navigation between empty and populated Overview, Film Log, and Stats. Report counts matched the fixture. Renaming after an opponent reorder retained the active opponent through reload, a failed Game Week write rolled back the rename, and a stale removal preserved newer charting. Card menus retained keyboard focus and closed on Escape, outside click, or when the anchor scrolled away. See the [opponents spec](tests/specs/65-desktop-scout-opponents.spec.js) and `.gate-artifacts/desktop-audit/batch-thirteen-scout-opponents/`. |
| `v2135` | 69 · Film charting sign-off | Chromium and desktop WebKit at 1440×900 verified wizard Back, Next, Skip, direct steps and keyboard field selection, rapid entry with templates, editing, duplicating, deleting, Undo, Redo, and reload. A delayed deletion preserved newer chart rows. The iPad retest in both orientations verified that Save stays visible, opens the confirmation, and persists the chart. See the [charting spec](tests/specs/66-desktop-scout-charting.spec.js) and `.gate-artifacts/desktop-audit/batch-thirteen-scout-charting/`. |
| `v2135` | 70 · Film Log sign-off | Chromium and desktop WebKit at 1440×900 verified padded search on legacy numeric data, combined filters and counts, empty reset, keyboard disclosures, column alignment and reload, and numeric sort in both directions. Group selection and Select Visible chose the expected calls. Bulk edit covered cancel, predefined and custom values, and a stale delete followed by retry. See the [film log spec](tests/specs/67-desktop-scout-film-log.spec.js) and `.gate-artifacts/desktop-audit/batch-thirteen-scout-film-log/`. |
| `v2135` | 71 · Scout reports and handoffs sign-off | Chromium and desktop WebKit at 1440×900 verified CSV and JSON downloads and imports with punctuation and multiline notes, archive restore and stale confirmation, Present keyboard focus, and the full and summary print documents. Chromium PDFs used Letter landscape and portrait respectively. Playbook opened the exact recommended calls. Game Plan accepted single, selected-box, and auto-routed sends and rejected a changed board. Script retained the entered period and minutes, and the Call Sheet link opened the page with the appended scout note. See the [reports spec](tests/specs/68-desktop-scout-reports.spec.js) and `.gate-artifacts/desktop-audit/batch-thirteen-scout-reports/`. |
| `v2135` | 06, 100 · Thirteenth fix batch retest | Quick smoke, globals, and contracts passed. All 20 focused cases passed in each desktop engine. Existing desktop Playbook and Game Plan print checks passed, and Scout charting passed in both iPad orientations and WebKit iPhone. See `.gate-artifacts/desktop-audit/batch-thirteen-chromium-final/`, `batch-thirteen-webkit-final/`, and `batch-thirteen-shared-print/`. |
| `v2136` | 72 · Installation and Identity sign-off | Chromium and desktop WebKit at 1440×900 verified trimmed and quoted search, Smart groups and counts, keyboard installed states, bulk All and Clear, drag and keyboard reorder after reload, readiness lists, and Smart Report roster. Template merge, replace, cancel, delete, and stale confirmation passed. Identity cards retained collapse state while toggling Vision. Both print entry points produced isolated Letter documents and returned focus. Existing iPad layout and desktop print checks passed. See the [Installation and Identity spec](tests/specs/69-desktop-installation-identity.spec.js) and `.gate-artifacts/desktop-audit/batch-fourteen-installation-identity/`. |
| `v2136` | 73 · Offense Builder sign-off | Chromium and desktop WebKit verified play, concept, and formation search, immediate Escape, all call-type filters, Rated Only, linked detail, ratings after write failure and reload, ordered recommendations, and exact unfiltered CSV. The desktop panes scroll independently at 1180×680. The iPad rail passed in both orientations. See the [Offense Builder spec](tests/specs/70-desktop-offense-builder.spec.js) and `.gate-artifacts/desktop-audit/batch-fourteen-offense-builder/`. |
| `v2136` | 74 · Signals sign-off | Chromium and desktop WebKit at 1440×900 verified all categories, component coverage, reversible Game Plan exceptions, keyboard dismissal and focus return, real muted clip playback, upload review and retry, details editing, replacement, and Cancel or Delete. Local fixtures supplied the clip and mocked upload and encoding. The cue panel kept long notes and Save Details in view. Existing iPad and iPhone layout checks passed. See the [Signals spec](tests/specs/71-desktop-signals.spec.js) and `.gate-artifacts/desktop-audit/batch-fourteen-signals/`. |
| `v2136` | 75 · Play media sign-off | Chromium and desktop WebKit at 1440×900 verified Playbook and Script entry points, the Play Editor’s selected tutorial, diagram preview, missing media, and focus return from nested fullscreen viewers. Local media fixtures produced actual H.264 clip and HLS tutorial playback after manifest, file, and token retries. A tutorial request that finished after dismissal could not start playback. See the [play media spec](tests/specs/72-desktop-play-media.spec.js) and `.gate-artifacts/desktop-audit/batch-fourteen-play-media/`. |
| `v2136` | 06, 100 · Fourteenth fix batch retest | Quick smoke, globals, and contracts passed. All 18 focused cases passed in each desktop engine. Existing iPad and iPhone layout checks and Chromium media smoke passed. See `.gate-artifacts/desktop-audit/batch-fourteen-chromium-final/` and `batch-fourteen-webkit-final/`. |
| `v2137` | 16, 17, 28 · Playbook row icon retest | Chromium and desktop WebKit at 1440×900 verified muted slate blue for presentation and study media, and team gold for Add to Week, film, and active Game Plan. Utility icons stayed neutral. The tested icons kept their accessible names, hover and keyboard focus states, and at least 4.5:1 contrast in both themes. Verified Present, Edit, Add to Week, Game Plan, and media entry points. See the [row actions spec](tests/specs/06-headers-toolbars.spec.js) and `.gate-artifacts/desktop-audit/batch-fifteen-playbook-icons/`. |
| `v2137` | 76 · Presentation sign-off | Chromium and desktop WebKit verified filtered Playbook navigation, Script row and Present All entry, Field View, shortcuts, practice wraparound, native fullscreen, and focus return. Setup order and Starting play kept the right slide and drawers, and auto-advance respected its timer. Pointer drawing, arrow, circle, erasing, undo, redo, and Clear passed. Zoom and pan kept marks on the play, and the downloaded JPG matched the visible diagram and ink. Clean View woke for keyboard and pointer in a short desktop window. iPad Setup passed in both orientations, and projector guidance cleared Next at 1024px and 1366px. See the [navigation spec](tests/specs/73-desktop-presentation-navigation.spec.js), [tools spec](tests/specs/75-desktop-presentation-tools.spec.js), and `.gate-artifacts/desktop-audit/batch-fifteen-presentation-navigation/` and `batch-fifteen-presentation-tools/`. |
| `v2137` | 77 · Player workspace sign-off | Chromium and desktop WebKit verified missing release, failed check and retry, and exact current and previous practice entry. A player’s review followed the account and published version through reload. The short viewport kept the pinned practice action and review confirmation visible. Playbook filters combined search, Personnel, Formation, diagram and notes, with accurate counts, clear, Escape, and focus return from Presentation. The Signals viewer retried a failed list, played a local MP4, and cleared a withdrawn clip. Unpublished practice and staff controls stayed out of the player view. See the [workspace spec](tests/specs/74-desktop-player-workspace.spec.js) and `.gate-artifacts/desktop-audit/batch-fifteen-player-workspace/`. |
| `v2137` | 06, 100 · Fifteenth fix batch retest | Quick smoke, globals, and contracts passed. Both desktop engines passed 12 media and Presentation cases, four Player workspace cases, and the Playbook row icon check. Existing iPad Playbook touch targets, layer focus and geometry, pinned practice, and landscape Presentation controls passed. See `.gate-artifacts/desktop-audit/batch-fifteen-presentation-chromium/`, `batch-fifteen-presentation-webkit/`, and `batch-fifteen-player-tablet/`. |
| `v2138` | 78 · Quiz and Homework sign-off | Chromium and desktop WebKit verified cold Practice entry, Script, Game Plan and Signals, mode and position selection, correct and missed feedback, resume after reload, and real Signal clip playback. Verified quizzes disabled offline, retried the same answer, resumed a recorded session, and showed the score after submission. Week, Season, and a player profile kept keyboard focus. Coach Setup and Repair opened the exact play and reported the saved change. Homework covered multi-character search, draft reload, preview cancellation, exact recipients, excluded-player visibility, and recipient completion. Local fixtures supplied release, identity, and scoring responses. See the [player quiz spec](tests/specs/76-desktop-player-quiz.spec.js), [coach and Homework spec](tests/specs/79-desktop-quiz-coach-homework.spec.js), and `.gate-artifacts/desktop-audit/batch-sixteen-player-quiz/` and `batch-sixteen-quiz-coach-homework/`. |
| `v2138` | 79 · Bulletin Board browsing sign-off | Chromium and desktop WebKit verified feed filters, paging, Saved, pinning, exact reply search, and copied links through sign-in. Automatic refresh and reconnection preserved the filtered feed, older page, open thread, scroll position, and focused reply. Escape dismissed a pending search. Pin conflicts loaded the current revision for a retry, and the clipboard fallback selected the exact link and returned focus. All 41 Bulletin Board API tests passed. See the [browsing spec](tests/specs/77-desktop-bulletin-browsing.spec.js) and `.gate-artifacts/desktop-audit/batch-sixteen-bulletin-browsing/`. |
| `v2138` | 80 · Bulletin Board formatting sign-off | Chromium and desktop WebKit verified keyboard bold, italic, links, color, highlight, and multi-line bulleted lists. Link editing and Cancel preserved selection. Inline styles, exact mentions, and photo and PDF attachments survived draft reload, publication, and reopened Edit. The bulleted-list control stores plain text so the same markers appear at every stage. The composer retained its footer at 1180×680 in dark theme. Existing attachment and formatting cases passed in both iPad orientations. See the [Bulletin Board spec](tests/specs/41-team-stream.spec.js) and `.gate-artifacts/desktop-audit/batch-sixteen-bulletin-formatting/`. |
| `v2138` | 06, 100 · Sixteenth fix batch retest | Quick smoke, globals, and contracts passed. Each desktop engine passed five Quiz and Homework, eight Bulletin Board browsing, and five formatting and shortcut checks. Shared compositor and managed layers passed in both iPad orientations. Existing coach source publishing, repair, and private Homework passed on WebKit iPhone. |

### First fix batch

| Point | Fix and verification |
| --- | --- |
| 08, 14, 20 | About and Terms open above sign-in and accept pointer and keyboard input. Verified nested navigation, Escape, close button, backdrop, and focus return, including the signed-in compact header. |
| 16, 36 | Desktop Script Library reopens with advanced filters collapsed and retains active criteria. Expanded filters use two compact columns. Verified desktop at 1440×900 and 1181×640, plus iPad WebKit portrait and landscape. |
| 20, 72 | Identity cards collapse visibly when their expanded state changes. Smart Installation Report receives and retains focus, supports keyboard Print, and closes on Escape. Verified desktop and narrow Identity layouts and the report’s keyboard path. |
| 20, 93 | Print Studio closes on Escape and restores focus to Print. Verified Chromium desktop and desktop WebKit. |

### Second fix batch

| Point | Fix and verification |
| --- | --- |
| 19–20 | Escape returns focus to the Playbook Filters, Data, or Columns trigger that opened the dismissed surface. Retested desktop and iPad drawer behavior. |
| 20, 24 | Call Sheet Display & Format stays out of the keyboard sequence while closed. Opening it focuses Close. Escape restores focus to Actions. A tab switch closes the drawer and preserves the new destination’s focus. |
| 19, 60 | Outside click and Escape dismiss the desktop Game Plan Play Types disclosure while keeping checked filters. The outside control retains pointer focus, and Escape returns focus to the trigger. Explicit Clear still clears the filter. |
| 66, 68 | Scout’s Active badge follows Dashboard opponent selection. Retested setting, changing, and clearing the opponent without reloading the Scout home. |

### Third fix batch

| Point | Fix and verification |
| --- | --- |
| 36, 46 | Script and Wristband filter checkboxes respond consistently to pointer, label, and Space activation. Wristband retains checked filters on tab return. Script adds the approved personnel version selected before a search change. Verified against the [library filter regressions](tests/specs/46-library-filters-and-selection.spec.js) and on desktop WebKit. |
| 44, 51, 96 | A saved Player-view wristband restores its three-column Classic layout, including slot 60 in the grid and both copies in preview. Verified reload in Chromium and desktop WebKit. See the [wristband display spec](tests/specs/39-wristband-cell-display.spec.js). |
| 20, 53, 56, 97 | Call Sheet Cell Fields count and bulk actions agree, Minimal clears Notes, and Large Print (3-Column) is available. Saved presets display their names, survive reload, and return focus on Cancel. Picker search, counts, and adding a play passed with a loaded source. See the [formatting spec](tests/specs/34-formatting-and-callsheet-switch.spec.js). |
| 20, 66, 68 | Canceling either optional Dashboard schedule prompt discards the new game. Confirming with blank optional fields still saves. The prompt starts with focus in the input and returns focus to Add Game, and Scout lists a newly activated opponent without reload. See the [workflow spec](tests/specs/03-workflow.spec.js). |
| 94 | Playbook print All/Clear includes vowel removal and uppercase. The isolated print document wraps long calls and preserves the full filtered list. The baseline Chromium PDF contained 106 of 170 calls and cut off the long alert. The fixed PDFs contain 170 calls and the full alert across two pages in Chromium and four in native Safari. See the [print spec](tests/specs/26-playbook-print-layer.spec.js). |

### Fourth fix batch

| Point | Fix and verification |
| --- | --- |
| 19–20, 31 | Saved Collections takes focus on open and Escape closes one layer at a time. Delete confirmations start on Cancel and restore focus to Delete on dismissal. The [Collections regression](tests/specs/35-playbook-actions-concurrency.spec.js) exercises the nested path. |
| 53, 59 | Switching to an unloaded wristband clears the Not On Sheet count and cached picker rows. Verified filters and counts on both sources with the [picker regression](tests/specs/36-callsheet-save-safety.spec.js). |
| 94 | A fixed two-column table preserves numbered order, wrapping, and the full filtered set in Safari and Chromium. The [Playbook regression](tests/specs/26-playbook-print-layer.spec.js) verifies an odd number of calls, print field controls, descending sort, and the generated Letter PDF. The rendering change addresses [WebKit’s print column limitation](https://bugs.webkit.org/show_bug.cgi?id=156300). |
| 20, 95 | Diagram cards now follow each period’s call settings and wrap long calls. The Wristband numbers option applies to both cards and detailed tables. Setup and preview take focus and dismiss independently of Workspace Tools. Verified with the [packet regressions](tests/specs/34-formatting-and-callsheet-switch.spec.js), both densities, and generated PDFs. |

### Fifth fix batch

| Point | Fix and verification |
| --- | --- |
| 12, 16, 24 | More actions is available at compact pointer widths. The focused last action stays visible after End, wheel scroll, and viewport resize. Retested 640px and 720px compact layouts and 769px direct actions. See the [header regressions](tests/specs/06-headers-toolbars.spec.js). |
| 85–87 | Roster name changes retain the player’s identity, account links, and tags. Package and sub-package name edits preserve the correct assignments and reject blank names. Personnel derived from Playbook remains read-only in Team Settings. See the [settings regressions](tests/specs/47-desktop-team-settings.spec.js). |
| 95 | Oversized Script Packet cards use a labeled expanded page with the full call, attached diagram, and coaching fields. Ordinary cards keep the selected density, with partial sheets where necessary to preserve order. See the [Packet regression](tests/specs/34-formatting-and-callsheet-switch.spec.js). |
| 97 | Game Plan board printing uses an isolated document, wraps calls in the standard layouts, and starts each bucket on a new page when requested. The column job follows board order across each row. See the [board print regression](tests/specs/19-gameplan-index-print-modal.spec.js). |

### Sixth fix batch

| Point | Fix and verification |
| --- | --- |
| 11, 15 | The manifest shortcuts for Call Sheet, Script, and Playbook now open the requested authorized destination through reload, sign-in, and first import. Quiz restores after it is selected from More. |
| 13, 20 | Exact command titles appear in search even when the command ranks below a default suggestion. Closing the palette after a pointer launch returns focus to Search or the compact More trigger in both desktop engines. |
| 16, 18, 24 | Removed the 67px gap at 200% Chromium zoom and kept the tab bar above the Playbook controls as the compact desktop shell scrolls. Chromium and desktop WebKit also kept the table scrollable at 769px on direct load. See the [header spec](tests/specs/06-headers-toolbars.spec.js) and `.gate-artifacts/desktop-audit/batch-six-compact-header/`. |
| 25 | A new search or Clear starts on the first page. Formation and play tags highlight matching text, and Clear returns focus to Search. |
| 86, 88 | Roster search matches the displayed # prefixes. After a roster or account update rerenders the active control, keyboard focus returns to the matching account chooser or roster control. |

### Seventh fix batch

| Point | Fix and verification |
| --- | --- |
| 12, 19–20 | Narrow staff desktops use More while the workbench stays in the desktop shell. Wide header buttons retain room for their labels and long account names shrink before the actions. More stays above the player’s study tabs. Print Studio, Player Accounts, and Account Security return focus to their visible trigger in both desktop engines. |
| 18 | The Playbook table uses normal rendering in compact pointer viewports. WebKit lays out the table when the shell switches to panel scrolling at 769px, including after Search takes focus. |
| 19–20, 56 | Escape closes the Call Sheet cell formatter and returns focus to the same call’s Format button. The Approved Personnel chooser keeps focus after a rerender. An unsaved note stays open with an explanation. |
| 53 | Call Sheet duplicate badges now use the saved play’s identity. Selecting an approved personnel variant preserves the duplicate count and category locations. |
| 85 | Player Home applies or clears the accent as a release arrives. The portal fields fit their single-line content, the logo field accepts supported image URLs, and a rejected save keeps the entered value and shows the failure. |
| 96 | Classic Wristband printing isolates the cards from the app shell and sets the direct-stock page container to the 6-inch card width. |

### Eighth fix batch

| Point | Fix and verification |
| --- | --- |
| 57 | Save As Copy makes a separate record even with an existing name. Saved sheet actions follow the displayed record after a reorder. Manage Saves opens one library dialog, and Retry stays available when a failed write blocks a switch. |
| 10, 88 | Coach Access shows study tabs that can actually be granted. Quiz grants persist, and explicitly granted Player Accounts opens from the header and More. Invitation drafts and manual links survive refreshes. Player row actions restore focus, and re-enabled players can sign in immediately with a new session. |
| 97 | Call Sheet and Game Plan use explicit Tabloid dimensions. Game Plan Index Cards print every face in an isolated document. Print cleanup restores focus and leaves the next job’s paper selection intact. |

### Ninth fix batch

| Point | Fix and verification |
| --- | --- |
| 09 | Both sign-in screens link to password reset and the server sign-in form confirms when a password has been updated. |
| 54 | Category Options responds to Escape after pointer activation. Reorder keeps keyboard focus on the edited control. Deleting or recreating a category clears its prior column mode. |
| 56 | Manage Presets deletes by the saved preset key and labels each removal button. A failed write leaves the preset and retry available. After removal, focus advances within the list or returns to Preset. |
| 97 | The one-page Game Plan layout wraps calls and measures the selected paper before printing. When the board needs more room, the coach can keep the selected settings and print the full board across pages or go back to adjust them. |

### Tenth fix batch

| Point | Fix and verification |
| --- | --- |
| 52 | Orientation, card, and face controls announce their selected state. Keyboard focus follows the selected card or face and returns to Full Sheet when leaving the card editor. |
| 55 | Sort retains focus during changes and rejects a stale sheet. Cancelling Custom Order preserves its saved values. Row Copy follows the current category face, and Reorder keeps its footer in view. |
| 58 | The fit warning stays visible during long card edits. Card Library reuses the existing linked card, opens saved cards in the editor, and protects the working card when deleting a library entry. |
| 59 | Sideline View has a focused Edit View exit and disables row editing. Stats, Constraints, and Stale ignore spacers and dividers. The source bar counts placed calls, and Constraints details use keyboard controls. |

### Eleventh fix batch

| Point | Fix and verification |
| --- | --- |
| 60 | Add Selected stays with the library selections. Advanced filters keep results in view and restore keyboard focus. Box pickers use current labels and reject a stale board or selection. |
| 61 | Reorder uses bucket IDs and shows current names. Collapse and the bucket picker’s name prompt keep keyboard focus. Delete clears the bucket’s settings, and Clear and Delete reject a changed board. |
| 62 | Move and Duplicate preserve the selected personnel version. Sort uses displayed values and includes hidden buckets when sorting all. The chip menu supports keyboard activation and Escape. |
| 63 | Red Zone and Touch Tracker use matching calls in the library and on the board. Coverage uses current bucket labels and order, and the matrix fits all columns at desktop width. Suggest rejects a changed board, and the Constraints shortcut names the Call Sheet it evaluates. |

### Twelfth fix batch

| Point | Fix and verification |
| --- | --- |
| 64 | Plans Center restores keyboard focus after a save and when it closes. Save As and rename keep the board and snapshot titles aligned. Compare shows the actual bucket and call names, and pending actions reject stale saves and boards. |
| 65 | Script and Index Card creation preview their destination before writing. Handoffs use the displayed bucket and call order, and single-box Call Sheet transfers share the full-plan preview and duplicate checks. |
| 66 | Search keeps the active opponent visible in the selector. The week label and notes stay in sync with the header and summary. Schedule actions name the game, keep keyboard focus, and reject stale removals. The active badge uses the theme’s readable success colors. |
| 67 | Resume remembers the last work tab for each opponent. Scouting opens the selected report. Start, Duplicate, and Restore resolve the selected opponent after a reorder. |

### Thirteenth fix batch

| Point | Fix and verification |
| --- | --- |
| 68 | Keep the active report and focus when activating, renaming, or returning to Scout home. Opponent removals check the current report. Scout cards keep their action menus available through WebKit layout changes. |
| 69 | Enter activates the focused wizard control. Step buttons and field choices keep keyboard focus. Rapid Chart templates update the visible choices, Save stays reachable while scrolling, and a delayed delete rejects a changed film log. |
| 70 | Search keeps a stable width so Filters stays under the pointer. The filter and column controls update immediately. Sortable headings announce direction, and grouped selection and bulk actions follow the visible calls. |
| 71 | CSV preserves quoted opponent names and multiline notes. Report archives follow opponent identity, and Present supports Escape and focus return. Print isolates the report and wraps notes. Recommended calls open accurately in Playbook and transfer to the reviewed Game Plan. Cancelling a practice period keeps Script intact, and Scout notes open on their Call Sheet page. |

### Fourteenth fix batch

| Point | Fix and verification |
| --- | --- |
| 72 | Installation keeps focus during search and editing, and readiness and reorder work by keyboard. Templates protect newer progress. Identity keeps collapsed cards when Vision changes. Both print actions use isolated documents. |
| 73 | Escape clears a pending search. Filters and recommendations recognize canonical call types, ratings retain keyboard focus and count current plays, and the theory and Playbook panes fit short desktop windows. |
| 74 | Game Plan signal exceptions can be toggled back. Upload, review, and Watch support Escape and restore focus. Replacing or removing clips preserves the component’s saved details, and long notes wrap beside the related controls. |
| 75 | Diagrams, clips, and tutorials offer recovery when a request fails. Clip and tutorial keyboard controls stay inside their viewer in fullscreen. Escape restores the originating control, and a dismissed tutorial stays closed when a late request returns. |

### Fifteenth fix batch

| Point | Fix and verification |
| --- | --- |
| 16, 17, 28 | Playbook row actions use slate blue and team gold where the action group benefits from a hue. Labels, icon shape, contrast, and focus identify each action in both themes. |
| 76 | Presentation shortcuts stay in the active presentation. Script row and Field View return to the launcher. Setup restores focus and refreshes the correct slide’s detail and discussion. Ink stays anchored through zoom and pan, JPG export keeps the visible composition, and Clean View reveals focused keyboard controls. |
| 77 | Players can mark the current published practice reviewed. Home keeps review and refresh controls in view. Previous Practices stays open through a redraw, Playbook filters restore focus to the correct opener, and Signals offers retry and clears withdrawn clips. |

### Sixteenth fix batch

| Point | Fix and verification |
| --- | --- |
| 78 | Quiz Setup loads from Practice on first use. Quiz choices, pause actions, receipt retries, and standings keep keyboard focus. Signal Study counts each distractor once. Repair keeps the saved practice frozen, and Homework keeps the typed query, selected recipients, and private submission intact. |
| 79 | Reconnection retries an open thread. Pin conflicts refresh the current revision even in a filtered feed, and exact-link clipboard fallback restores focus. |
| 80 | The composer owns the link shortcut, restores the live selection, and reopens links across mixed styles. Bullets preserve styles and mention ranges. Upload controls and the sticky footer fit the composer at short viewport heights. |

### Open desktop findings

| Point | Severity | Reproduction and evidence |
| --- | --- | --- |
| 67 | Archived week work | Archive a week, change the open Script, Wristband, or Call Sheet, then restore the week. The archive restores its context and notes. Those module links open the shared current drafts, so the archived week’s versions remain unavailable through Dashboard. |
| 97 | Native paper defaults | Selecting Legal landscape in Game Plan opens Safari’s native dialog at Letter portrait on this Mac. Selecting Legal landscape in the native dialog produces the requested PDF. Chromium uses the app’s chosen dimensions directly. |
| 97 | Native Cancel and duplex | Native print cancellation and physical 4×6 duplex feed alignment still need verification. The exported front and back faces already share stock and artwork dimensions. |
