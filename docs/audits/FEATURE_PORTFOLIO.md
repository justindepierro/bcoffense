# BCOffense feature audit and proposed roadmap

19 December 2026 · Original inventory at v2223 · Updated through v2248

## Winter cleanup decisions

- **Keep Pre-Shift choices in the Play Editor.** Coaches choose one starting shift per call in Practice Script, Call Sheet or Wristband. See [Pre-Shift](../architecture/PLAY_LABELS.md#pre-shift) for the example and saved-call behavior.

- **Enhance Offense Builder.** A name can have several formations. Builder now uses the same component checklist as Game Plan and keeps preference stars on the play name. Expand a partial teaching count to see missing components.
- **Consolidate weekly selection in Playbook Collections.** In Builder, filter the visible names and choose **Build shortlist**. Review each variation and declared answer, including unrated answers outside the filter. Missing answers are labeled. Check individual calls and save a new named collection. Use the existing Playbook Collections actions for practice and Call Sheet transfers. Requires Builder and Playbook access and permission to edit. No ratings, active filters, saved plans or CSV columns change.
- **Keep Installation and grading separate.** Plan Health already distinguishes teaching, scheduled reps and permission-limited logs. A missing or inaccessible checklist stays unchecked. Plan Health and Script can add selected components directly to Installation.
- **Keep the existing constraint checks in their respective workflows.** Use the Playbook Classification Audit for declarations and the Call Sheet for actual placements. The [label guide](../architecture/PLAY_LABELS.md) describes current routing and review.
- **Leave Identity and Vision unchanged.** The earlier proposals below are on hold. No navigation or permissions have been withdrawn. Scout recommendations now show opponent and sample evidence. See the [Scout guide](../architecture/PLAY_LABELS.md#trace-a-scout-recommendation).

## Play workflow and Game Plan · v2246

- [Play workflow](../architecture/PLAY_LABELS.md#follow-a-play) connects current preferences, placement, planned reps, sheet sides, wristband numbers, teaching and authorized readiness history.
- Plan Health, Coverage, Variety and suggested matching criteria read distinct linked editor calls. Smart Fill names the applicable bucket rule. Manual placements, targets and saved snapshots stay intact.

## Coach Home · v2244

- Live game-week readiness and the prep checklist share the same eight checks. Coaches can open the relevant workspace from the weekly totals.
- The [Data integrity review](../architecture/PLAY_LABELS.md#review-the-current-week) checks current work by default. Saved records are opt-in for each review. No repairs or migrations run.

## Cross-module play identity · v2243

- Game Plan library selection, personnel and editing follow the linked source. Printed calls share the board’s personnel lookup. Saved Call Sheet index card keys remain unchanged.
- Smart Merge skips ambiguous pairs, checks linked copies against the complete pre-import Playbook, and retains local edits. No existing records are migrated.
- Browser suites 59, 122 and 125 exercise identical calls, filtered editing, personnel versions, reversed CSV rows and saved copies across three workspaces.

## Wristband audit · v2242

- Library filters group type aliases. Usage and duplicate checks respect season boundaries and visible cells. The editor supplies linked types for totals and CSV export.
- Script and Call Sheet share visible numbered cells. Imports and exports honor cell personnel selections. Call Sheet skips ambiguous legacy numbers and conflicting source IDs.
- Browser suites 91, 118 and 144 cover downloaded files, merged cells, source changes, saved wording, manual links and single-card imports. No saved-card migration is required.

## Script output and template audit · v2241

- Table print, packets, clipboard, CSV, text and template previews use one read-only view of linked classifications. Saved practice wording and manual coaching fields remain local.
- Period reads keep original row identities. Duplication and template insertion make independent copies after resolving the source. Day Template browsing no longer writes normalized records on read.
- Browser suites 112, 117 and 141 cover legacy links, independent edits, failed period saves, draft isolation, print and downloaded files.

## Smart Script audit · v2240

- Removed the sequencing bonus for blank downs. Hit charts supply direction only. Type variety and run/pass balance share the editor vocabulary.
- Connected the preview to the existing Game Plan and Installation reviews. Staff see coverage for each period without changing the plan.
- Combined preferred-field application for a selection, period and whole practice. Smart Script uses the same fill-only behavior for manual coaching fields.
- Browser suites 112 and 149 cover period navigation, current and historical practice rows, scoring, cancellation, undo and stale reviews.

## Practice and game-week audit · v2239

| Competing behavior | Decision |
| --- | --- |
| The Script badge counted each bucket copy, while Plan Health counted distinct calls. | Use one current-source and personnel comparison across Plan Health, Script and Dashboard. Count repeated practice rows once each. |
| Reconciliation could remove old Script rows. The legacy push had an independent append and undo path. | Retire removal from reconciliation. Route the legacy entry through the selected-call review. Keep the board-order Create Script workflow and share its save, receipt and undo handling. |
| A board label could look like an approved personnel version. | Use the editor version for practice, teaching and transfers. Retain visual overrides on the board. |
| A flag, tag or setup check could imply game-day readiness. | Display actual coverage separately. Count visible Call Sheet placements and Wristband cells using their effective versions. |
| Scout picks and saved scripts have different roles from the open practice. | Keep recommendations separate until drafted. Keep historical practice totals in Playbook usage. |

See the [practice guide](../architecture/PLAY_LABELS.md#review-practice-coverage) and browser suites 62, 147 and 153. The older roadmap below remains historical. Identity and Vision remain on hold.

## Original assessment

**Start with one coaching question. Which calls on this week's Game Plan still need teaching or reps?** Installation, Script and Playbook each hold part of the answer. Put their evidence beside the actual calls before adding another screen.

## Decisions for the older tools

| Tool | Recommendation | What the coach gains | Effort |
| --- | --- | --- | --- |
| Installation Guide | Enhance | Review missing components by call or practice period and mark selections taught. | M |
| Coach Grading Test | Enhance within the admin pilot | See actual work logged beside teaching coverage. Keep the grading experiment private. | M |
| Offensive Identity | Shelve the standalone tab after moving its contents | Read and print the same philosophy from Offense Builder. Keep direct access for staff who only have Identity permission. | M |
| Vision Mode | Consolidate the controls, retain the rules | See when a preference affects selection or ordering. Keep a quick toggle until a replacement works on every layout. | M |
| Offense Builder | Enhance | Use offseason ratings and missing complements to assemble a short list for the week. | M |
| Constraints | Consolidate the review | See whether a warning describes the playbook, drafted plan or actual call sheet before changing anything. | M |
| Scout / Defensive Tendencies | Enhance | Trace a recommendation back to the opponent, situation and sample that produced it. | M |

**How to read the inventory.** Enhance means keep the workflow in its current home and improve the named step. Consolidate means reuse a specific existing tool or entry point. Shelve means withdraw a standalone surface only after preserving the underlying capability. S means a local presentation or routing change, M spans multiple views or permission checks, L changes stored data, publishing or shared behavior. Sizes apply to the proposed work. They are relative estimates.

This is a source and test inventory of all 13 tab destinations plus shared tools. It groups related commands by coaching job. Evidence comes from [navigation](../../js/app-navigation.js), [markup](../../index.html), [page menus](../../js/page-actions.js), [commands](../../js/app-command.js), [deferred features](../../js/feature-loader.js), [role checks](../../js/auth.js), [storage](../../js/storage.js) and [browser specs](../../tests/specs). Spec numbers below identify existing examples. No usage analytics, staff interviews or live account review were used. Recent maintenance and a quiet commit history both say little about coaching value.

## What changes the decision

### A call can be installed in three different senses

- [Installation](../../js/installation.js) tracks ten categories, including formation, protection, concept and play. [Its drilldowns](../../js/installation-render.js) use component coverage.
- [Offense Builder](../../js/offensebuilder.js) originally checked the play name against the installed plays list. It still groups ratings by name. Two formations sharing a play name can share stars while requiring different teaching.
- [Play Readiness](../../js/play-readiness.js) uses a stable source ID with fallbacks. Its initial tier can be inferred as installed or core from play metadata. That tier sets rep targets. It does not certify checklist completion. The grading switch requires admin access.

Example for testing the proposal: mark Power taught and leave Trips untaught. An Ace Power rep must not give Trips Power credit. Show “Trips still needs teaching”, “2 planned reps” and, for authorized grading users, “No reps logged” separately. Never infer mastery from a star, an assigned quiz or a scheduled rep. Keep unknown and zero distinct.

### Vision has live consequences

[Vision](../../js/vision.js) holds a fixed 2026 framework. [Game Plan](../../js/gameplan-smart.js) uses Picture preferences, [Call Sheet](../../js/callsheet.js) prioritizes families during auto-fill, [Script](../../js/script-vision.js) compares reps with targets and [Constraints](../../js/constraints.js) changes checks. Removing the switch could strand a stored preference. Retain on/off behavior and label its effects before considering a season-specific editor.

Three similarly named tools serve different purposes. [Identity](../../js/identity.js) is the printable reference. [Identity reporting](../../js/playbook-reports-identity.js) analyzes the playbook. [Category cleanup](../../js/playbook-identity.js) writes preferred fields. Only the first is a candidate for losing its own tab.

### Existing connections worth keeping

[Scout](../../js/tendencies.js) already supplies situational scoring. Spec 68 covers routing recommendations to Playbook and Game Plan, practice preparation and Call Sheet notes. [Game Plan health](../../js/gameplan-health.js) already includes coverage and opponent comparison. [Call Sheet constraints](../../js/constraints-ui.js) evaluates the actual sheet even when launched from Game Plan. Builder's missing concept check asks whether an answer exists anywhere. Keep these scopes separate and label the source on each result.

## Feature inventory

### Plan the week and develop the offense

| Current tools and where to find them | Decision | Next improvement | Size | Specs |
| --- | --- | --- | --- | --- |
| Home · schedule, opponent, notes, weekly tasks, resume | Enhance | Resume the first unfinished coaching task with opponent and week visible. | S | 63–64 |
| Home · duplicate, archive, review past weeks, fill a category | Enhance | Mark archived context on every handoff and preview the active destination. | M | 96, 147 |
| Identity · statement, cards, print | Shelve | Replace its navigation slot with a reference link after the access checks below. | M | 17, 69 |
| Vision · header, More, command search, Picture filters and Pulse | Consolidate | Share one status and explanation across shortcuts. Keep player Practice free of Pulse. | M | 119, 156 |
| Builder · search, type, Rated Only, stars, CSV | Enhance | Label stars as play-name preferences. Show matching variants before sending. | S | 18, 70 |
| Builder · concept links, gaps, touches, suggested complements | Consolidate | Open a scoped Playbook collection for review using existing relation and selection tools. | M | 70, 116, 128 |
| Installation · ten checklists, search, smart base plays, bulk changes, reorder | Enhance | Plan Health and Script use exact, opt-in checks even in smart base mode. | M | 17, 69, 153 |
| Installation · templates, merge, replace, readiness drilldowns, print | Enhance | Preview changed component counts and retain the current order on cancel. | M | 69 |
| Scout · opponents, rapid charting, wizard, templates, film log, bulk edits | Enhance | Show opponent and filtered snap count while entering or editing film. | S | 65–67 |
| Scout · game groups, reports, archive, presentation, CSV/JSON, print | Enhance | Carry the game sample and situation into recommendation previews. | M | 68 |
| Game Plan · library, buckets, Holding, auto-route, reorder, bulk assignment | Enhance | Flag unassigned calls and link each to the existing routing review. | S | 58–59, 164 |
| Game Plan · Smart Builder, matching, health, touches, variety, coverage, vs Defense | Consolidate | Use health detail to route to the appropriate existing analysis and show why a pick ranks. | M | 58–62 |
| Game Plan · named plans, compare, templates, 7-on-7, send and print | Enhance | Show active plan, opponent and marked/all/bucket scope before transferring. | M | 61–62 |
| Game Plan · Call Sheet Constraints shortcut | Consolidate | Keep the shortcut, name the actual sheet and explain when the plan differs. | S | 12, 62 |

### Build, teach and assess plays

| Current tools and where to find them | Decision | Next improvement | Size | Specs |
| --- | --- | --- | --- | --- |
| Playbook · CSV import/export, field cleanup, vocabulary and duplicates | Consolidate | Start from Data Health, preserve filtered scope and preview affected rows before edits. | M | 119, 121, 125 |
| Playbook · editor, personnel versions, tags, families, opposites, same-as | Enhance | Show which variants inherit changes and which have explicit overrides. | M | 103, 107 |
| Playbook · search, filters, collections, multi-select, send, print | Enhance | Keep collection and selection counts visible through handoffs. | S | 101, 110, 116, 128 |
| Playbook · balance, situations, touches, complements, identity reports | Consolidate | Return each report result to the matching filtered calls with a clear way back. | M | 119 |
| Playbook · category cleanup and responsibility inheritance | Enhance | Distinguish changes to routing fields from changes to coaching assignments. | S | 121 |
| Playbook · diagram health, clips, tutorial video, media inventory | Consolidate | Link missing assets to their repair tools and recheck release status afterward. | M | 72, 157, 159 |
| Signals · component library, upload review, selector, study clips | Enhance | Show affected calls when a component clip is replaced. | M | 71, 163 |
| Script · library, Coach Grid, periods, templates, timeline, reps, hash and personnel | Enhance | Show missing teaching items for the selected period with a return to the same row. | M | 105, 109, 112–114 |
| Script · Smart Script, practice alerts, sorting and shuffle | Consolidate | Preview which plan gaps a proposed period covers before applying it. | M | 140, 149, 162 |
| Script · saved practices, drafts, compare, merge, undo, exports and packet | Enhance | Summarize duplicate handling and changed rep totals before merge. | S | 117, 140–142 |
| Script · wristband numbers, sending work, player visibility and publishing | Enhance | Preview the player-visible subset separately from the coach print set. | M | 10, 92, 122, 144, 157 |
| Playbook / Script · presentation, swipe, projector, markup, position lock, media | Consolidate | Keep the shared viewer and return to the originating call after study or discussion. | S | 73, 75, 99, 154 |
| Grading · quick score, action and rep logs, history and corrections | Enhance | Pilot recorded reps alongside checklist evidence without widening admin access. | M | 153 |
| Quiz · Homework, sources, custom questions, assignments, resend and archive | Enhance | Link source repairs to the affected assignment while retaining managed grants. | M | 79 |
| Quiz · recognition, signal study, progress, awards and leaderboard | Enhance | Offer review of missed material privately. Keep authoritative results separate from local practice. | M | 76, 79 |

### Sideline and print

| Current tools and where to find them | Decision | Next improvement | Size | Specs |
| --- | --- | --- | --- | --- |
| Call Sheet · categories, targets, notes, layout, sort, presets and templates | Enhance | Preview each side before applying layout changes and retain independent display settings. | M | 51, 53–54, 145 |
| Call Sheet · auto-fill, suggestions, scouting badges and constraints | Consolidate | Explain opponent evidence, rule warnings and Vision ordering in the same review. Require an explicit add. | M | 12, 56 |
| Call Sheet · Game Plan drawer, stats, Not On Sheet, wristband link, Sideline View | Enhance | Surface missing numbers before going offline and preserve a direct return to editing. | M | 56, 93 |
| Call Sheet / Game Plan · 4×6 index cards, library, preview and print | Consolidate | Share the output preview and distinguish generated cards from saved editable copies. | M | 55, 129 |
| Wristband · cards, grid, logos, Classic/Player, cell editor, sort, batch and find/replace | Enhance | Preview renumbering and changed cells before bulk operations. | M | 98, 102–106, 115, 131 |
| Wristband · favorites, filters, auto-fill, Smart Fill, missing plays, saves and templates | Consolidate | Show which cells each fill will change and keep manual edits visible. | M | 118, 123 |
| Wristband · build from source, reconcile, send, CSV and print | Enhance | Flag stale source links before sending numbers or printing. | M | 92–94, 108, 124 |
| Print Studio · Script, Scout, Game Plan, Call Sheet and Wristband | Consolidate | Use the existing warning cards for final review. Keep each editor's direct print path. | S | 90–91, 94 |

### Players, communication and operations

| Current tools and where to find them | Decision | Next improvement | Size | Specs |
| --- | --- | --- | --- | --- |
| Player Home · practice review, ready response, study tabs and release refresh | Enhance | Distinguish “reviewed this version” from assessed performance. | S | 07, 74, 157 |
| Bulletin Board · posts, composer, attachments, tutorials, saved items and search | Enhance | Show whether a shared item remains accessible to the selected audience. | M | 41, 77, 80 |
| Board · calendar, RSVP, polls, acknowledgments, play review and reminders | Consolidate | Route outstanding responses through Home to the original item. | M | 41, 44 |
| Play discussions · questions, official answers, reactions, markup, moderation and retry | Consolidate | Keep one thread per discussion across the inbox, presentation and play entry points. | M | 83, 150, 158 |
| Notifications · drawer, push preferences and announcements | Enhance | Explain which channel will deliver each alert and retain in-app access. | S | 83, 152 |
| Team Settings · branding, roster, personnel, packages and depth chart | Enhance | Preview affected assignments before roster or package changes. | M | 47, 84, 134 |
| Accounts · player invites, coach grants, credentials and sign-out | Enhance | Summarize effective permissions before a feature moves. Preserve independent grants. | M | 49–50, 52, 127, 160 |
| Workspace · local saves, sync, upload queue, staff publish and player release | Consolidate | Link each unresolved item in status to its owning repair action. Keep local save and player release distinct. | M | 87, 133, 157 |
| Recovery · backups, staged restore, rollback, held work, old diagrams and seasons | Enhance | Keep team, season, source and replacement scope visible through confirmation. | M | 85–86, 142, 146, 151 |
| Shell · keyboard commands, help, mobile shortcuts, offline mode, updates and diagnostics | Consolidate | Keep route names and role checks consistent across search, menus, help and restored tabs. | M | 01, 88–89, 97, 126, 165 |

## Proposed delivery order

1. **Pilot a read-only Game Plan review (M).** Add “Needs teaching” to existing plan health. Reuse `getPlayInstallRating` and its missing details, already used in Playbook. Match the selected practice by stable source ID, with a unique legacy match only. Count planned reps once per script row even if a play is in several buckets. Keep unmatched copies separate. Show recorded work only with the existing grading permission. If a source is unavailable, explain that and omit its counts. No new stored score.
2. **Make the review useful on the field (M).** Let a coach open the missing Installation item or send selected calls through the existing Script flow. Preview period, duplicates and opponent. Confirm once, support cancel and return to the same bucket. Verify that resolving a missing component updates the review without altering grades.
3. **Connect offseason decisions (M).** Take Builder stars and complement gaps into a reviewed Playbook selection. Require explicit variant selection for shared names. Preserve ratings and CSV semantics. Test renames, no matching call and a play without a source ID.
4. **Trial the Identity move (M).** Offer the reference inside Builder first. Ask a staff member to find the philosophy, print it and change Vision from a compact screen. Withdraw the standalone tab only if the access and rollback checks below pass. Keep it if the move adds friction.
5. **Unify scouting explanations (M).** Trace one opponent report through Smart Builder to an actual sheet. Show the sample, plan versus sheet scope and reason for each recommendation. A changed opponent must invalidate the preview. Missing film must never look like a measured zero.

Defer a season-editable Vision framework, rating-key migration and any combined player mastery model (all L). Each needs an explicit data model, ownership rules, archive behavior and migration tests. None is necessary to answer the first coaching question.

### Conditions for shelving a surface

- Verify the replacement with staff who use it. Record the workflow and any lost shortcut. If the only evidence is age, leave the feature in place.
- Test Identity-only, Builder-only, both, neither and player roles against [coach grants](../../js/coach-access.js). Keep the original permission boundary. An Identity-only coach needs a direct reference route without opening the Builder workbench.
- Preserve restored tabs, command search, help, print, keyboard return and the saved Vision preference. Exercise desktop, iPad portrait and landscape, phone and an offline staff reload. Check superseded routes against [the surface inventory](../architecture/UI_SURFACE_INVENTORY.md).
- Keep code and stored data intact. Hide only the redundant entry after parity. Defer loading only when shared callers and offline availability are verified. To roll back, restore the entry and original route, reload the existing preference and repeat the role and print checks.

These proposals complement the [product cleanup audit](PRODUCT_CLEANUP_AUDIT.md). The [active roadmap](../roadmaps/CONSOLIDATED_ROADMAP.md) remains the source for release priorities. No deployment of this document changes a coaching workflow.
