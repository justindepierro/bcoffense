# How BCOffense labels a play

Updated for v2262. Use this guide when a call looks assigned somewhere unexpected.

## What counts as a duplicate?

- **Playbook Health and the CSV import summary** compare the full call, including motion, protection, line call, tags and tempo. Differences in practice notes or preferred downs alone still produce a match for review. Review the coaching details before combining rows.
- **Script** keeps every practice rep. The On badge needs a unique Playbook match and the selected personnel package. An ambiguous older row cannot mark every same-name play.
- **Script to Wristband** and **Create from Script** count a repeated call once. Different source plays, seasons, personnel packages, starting shifts and practice formation or back tags stay separate. With Prevent Duplicates on, **Fill empty cells** also skips matching calls already visible on a card. Turn it off to place another copy. Building a new card always starts a separate set.
- **Call Sheet Index Cards** keep separate linked sources and tagged calls. Existing cards still recognize older saved keys and formatting. If a legacy key could refer to multiple sources after a refresh, review that card before printing.

## After a Play Editor change

Saving a linked play updates the working Script. Reps, assignments, practice notes, call overrides and Pre-Shifts stay with the rep. Opening the Call Sheet or Game Plan refreshes linked calls while retaining cell formatting, notes, board flags and manual number links. A repeated refresh skips unchanged rows. Saved practice files and Wristband call names keep their wording.

If you remove an approved personnel package, existing calls keep the saved version where available. Plan Health flags the unavailable package. Open the personnel control to choose a replacement. Changing packages retires the previous number link on that placement. Review the new number before printing. A missing or ambiguous source link cannot update a saved call automatically.

Use **Playbook → Data Health → Saved Calls → Check saved calls** to compare active saved practices, saved wristbands, the current Call Sheet and all opponent boards with the Play Editor. Expand a document to see the locations and differences. Arrows show the saved field first and its current value second. Removed Pre-Shifts, unavailable packages and unresolved source links need manual review. Older wording can be intentional. Check the named placement before printing.

The scan reads local records on demand and leaves documents and the health score unchanged. It excludes unsaved Script and Wristband drafts, archived snapshots, deleted practices and historical versions. It compares the underlying call fields for the selected package, ignoring notes, display overrides and manual tags.

## Search for a call

Search for `3rd down` to find plays marked for third down in the Play Editor. A play marked `2nd / 3rd` appears for either down. Typing `third & short` also requires Short. A mention in a note or bucket name cannot supply a missing down. Bare numbers remain available for text searches.

Playbook, Game Plan, Script, Wristband and the Call Sheet Playbook picker count each source play once. Personnel and formation must match on the same approved version. Script favors the primary call on a tie. The Call Sheet picker adds the version it shows. When you switch to a linked Wristband, each numbered call counts separately and keeps its own personnel and Pre-Shift.

### Global search

Open **Search** or press **⌘ K** on Mac or **Ctrl K** on Windows. Use **Plays** for the full library, **Practices** or **Wristbands** for saved documents, and **Commands** for navigation and tools. Saved document searches match a title or date and terms from the same saved row. In **All** or **Wristbands**, use **#11** or **#B11** for an exact visible cell number. Combine it with a document name or a word from the same cell. Use **Plays** to find a number mentioned in Playbook notes.

Search rechecks the selected saved document before switching tabs and after draft confirmation. If the record changed, was deleted or no longer has a unique ID, review the latest results before loading it. Search also rechecks the active opponent and matched placements when you run an action from a placement search.

- In **All** or **Plays**, try `3rd & 2`, `3&5` or `third and 8`. The search shows the matching distance group. Short covers 1–3 yards, Medium covers 4–6 and Long covers 7 or more. A bare number stays free text.
- Combine `12 personnel`, `pre-shift Hag`, `PA` (Play Action), `shot play`, `2-minute` or `high red zone` with a call name. These phrases check the Play Editor fields. Use double quotes around a phrase such as `"shot play"` to search literal text, including notes.
- Try `3rd & short pers:12`, `formation:Rex motion:Odell`, `situation:"Shot Play"`, `zone:"High Red Zone"` or `pre:Hag`. A Pre-Shift search finds plays with that option in the editor. It does not assign the shift.
- Use `in:plan` for placements on the active opponent board, including Holding, and `in:sheet` for the current Call Sheet. Combining the two requires the same source and personnel package in both. Placement filters do not check which Pre-Shift was selected.
- Choose **Preview** or press **Alt/Option + Enter** to see the full call for the matching personnel version. Matching words are highlighted. Coaches can check the diagram when available and see Pre-Shift options separately from the call. **Results** or **Escape** returns to the selected play.
- **Where used** shows linked placements for all personnel in the current opponent’s Game Plan, current Call Sheet, practices and wristbands. Expand it on phones. The count is placements, so a three-rep row counts once. Open editors take precedence over their saved copies. Each linked row shows its selected starting shift when present. A same-name call or a preferred situation alone never proves placement. Select a placement to focus its exact practice row, wristband cell, Call Sheet hash or Game Plan entry. Saved documents use the usual draft prompts. Search rechecks the destination and warns if it changed or is hidden.
- Actions appear alongside the preview. Adding to Script uses the matched personnel package. The Game Plan and Call Sheet quick actions are available for primary packages. Use the destination’s personnel controls for alternate versions.
- Search suggestions are optional. A spelling suggestion never changes the query until you select it.

## Pre-Shift

In **Play Editor → Blocking & Motion → Pre-Shift**, enter starting shifts such as `Hag, Zip`. Press Enter to add another. Select a chip again to remove it. The base call remains **Rex Odell Glitch**. The ordinary Shift and Motion fields still describe what happens once the offense gets there.

Choose **Pre-Shift** from the Script row’s **Aa** button, the Call Sheet play menu, or the Wristband cell editor. Choosing Hag gives **HAG → Rex Odell Glitch**, spoken “Hag to Rex Odell Glitch.” Choose **Base call** to clear it on that rep or cell. Existing manual Wristband tags retain their parentheses.

Each placement stores its choice. Sending a full Script or a single period to Call Sheet keeps the selected shift. Importing categories into a period skips repeats only when the play, personnel and starting shift match. Removing an option from the Playbook leaves it marked **(saved)** on existing calls. A published practice includes the chosen shift, while the alternatives stay with coaches. Number matching, linked passing rows, Script placement counts and index cards distinguish shifted calls. The Playbook, Game Plan and grading still track a single source play. Picker location badges show all approved personnel using the same starting shift. A custom Wristband component order moves the manual tags only. The selected starting shift stays ahead of the call.

To check a change, run [the Pre-Shift browser tests](../../tests/specs/pre-shift.spec.js). They cover adding the original call back after a shift edit, clearing a choice, undo and redo, stale editors, printed cards and CSV exports.

## Transfer calls through Game Plan

Sending a Script or Wristband to Game Plan keeps the selected Pre-Shift and approved personnel together. For example, **HAG → Rex Odell Glitch** and **Rex Odell Glitch** can occupy different numbered cells and be scheduled separately. Both link to the same Playbook play. Changing a Pre-Shift on one copy leaves the others alone.

Automatic routing skips matching calls already drafted, including in hidden boxes. A copy in Holding stays there and only blocks a second copy in Holding. Picking a specific box checks for duplicates in that box so you can intentionally put the call in several situations.

If the opponent, board, source calls or linked Playbook details change while you review a send to Game Plan, reopen the transfer to review the current calls.

## Check the Call Sheet

**Personnel** uses the active opponent’s drafted Game Plan calls. Hidden boxes count. Holding stays out. Repeated calls appear once per approved personnel version. Open the review count to find calls with missing personnel, unavailable versions or unrecognized types. Print uses the same groups.

**Stats** counts every placement. The unique count and duplicate badges distinguish personnel versions and Pre-Shifts. A badge counts distinct categories. Linked calls use the current editor type and personnel for Stats and CSV. Option counts as Run Option and exports as Option. RPO counts under Other. Clearing the editor type leaves the call unclassified.

**Scouting Intel** computes blitz percentage from marked snaps. Choose None for a confirmed no-blitz snap. Blank entries count toward the overall sample only.

## Follow a play

In the Playbook table, click **Workflow** or the status chips beside a play. On a phone, tap the clipboard at the right of the play title. On a tablet, use **Workflow**. On the Game Plan board open a linked call’s menu and choose **Play workflow**.

The panel separates the Play Editor’s current preferences, the call’s actual buckets and the destination automatic routing would choose today. It lists planned reps in the open Script, periods, working Call Sheet categories and sides, and all visible numbered Wristband locations. Installation uses the component checklist. Where grading is enabled and permitted, practice history covers all personnel versions and stays separate from scheduled reps. A missing log does not prove the play was never practiced.

**Game Plan → Plan Health** lists uncovered scenarios, the most common editor formations, personnel and concepts, and how many placements have missing or ambiguous links or unavailable personnel versions. Each linked source counts once toward coverage, even across multiple approved personnel versions. Practice targets still distinguish those versions. Manual bucket targets count placements. A situation with one or two answers earns half credit, three or more earn full credit.

## Review the current week

From **Dashboard → Data integrity**, choose a finding or **View full report**. On a phone, use **Data integrity** beside Coach Home. Full-access coaches and admins can search by call or location and filter by workspace. The review checks the Playbook, active board, open practice, working Call Sheet and visible Wristband cells. **Current + saved work** adds other opponents’ boards, named plans, saved practices, sheet snapshots and saved bands.

- **Missing links** include missing source IDs, unmatched older calls and unavailable personnel versions.
- **Ambiguous matches** flag duplicate source IDs or multiple possible sources for an older copy.
- **Changed copies** show the stored value → current editor value. Compare the named placement before changing anything. Manual adjustments and snapshots can intentionally differ.
- **Conflicting labels** use the Classification Audit’s full-call grouping for type and base play.

Each placement is checked separately. The report never edits records or infers a declaration from a box. If a workspace could not be checked, the report names it.

## When two calls look alike

Game Plan library selections use the Playbook source and season. Two plays can share the same wording and still have different personnel options. **Edit play in playbook** opens the linked record even when the Playbook filter hides it. Call Sheet imports into a Script period keep separate personnel versions and skip repeats of the same version.

A saved source ID follows a rename. If that source is missing, a similar name cannot replace it. Older copies without IDs need one matching call in the Playbook. A preferred down or a coaching note does not identify a call.

**Smart Merge** compares the supplied call fields, then type, personnel, formation and play, then formation and play. Each match must be unique on both sides. The preview and completion report identify ambiguous rows that will be skipped. To retry, include the fields that distinguish the calls, such as motion or tags. Linked copies receive changed fields only when they still match the pre-import values. Existing plays absent from the CSV stay in the Playbook.

## Review practice coverage

**Game Plan → Plan Health → Practice coverage** compares the open Script with the active board. Change the rep target for this review (initially three). Under target includes unscheduled calls. An empty Installation checklist makes a call with zero checks and zero planned reps **Untouched**. A missing or unreadable checklist leaves teaching unknown. No logged grades enter this comparison.

**Dashboard → Game-week coverage** shows Plan Health alongside the matched calls installed, scheduled, in visible Call Sheet categories and on current Wristband cards. A flag alone gives no coverage. The dashboard reads the working sheet before the Call Sheet tab initializes. These counts describe the current workspaces. Check the opponent and open practice before relying on them. The weekly readiness score retains its original setup checks.

**Game Plan → To Period** opens the selected bucket in board sort order. Unscheduled calls start checked. Check a scheduled call to add another rep. Choose **Add** to preview the selection, then choose the destination period to append it. Cancel either step to leave the Script alone. With no periods, choose **Create Period 1**. Save to the library or keep the recovery draft.

**Script → Reconcile with Game Plan** offers the same review across drafted buckets. Previous Script rows stay in place, including older calls removed from the board. The separate **Load Game Plan** and **Load JV** library actions include Holding. **Create Script** in Game Plan appends new periods for unscheduled calls in board order.

All four paths resolve the current Playbook source and approved personnel version, retaining the season boundary. Board-only personnel labels stay local. A Script personnel override counts toward matching personnel only. Missing or ambiguous sources and removed variants stay at the source for review.

## Check a Wristband number

The Wristband library groups aliases under the editor type. **Run Option** finds both Option and Run Option. The run/pass totals and CSV use the current type for a uniquely linked call, including a cleared type. The CSV keeps the call name on the card and includes the personnel version selected in the cell.

Script and Call Sheet read visible calls in printed number order. Merged slots and inactive Player rows have no separate number. A cell selection takes priority over the version sent from Script. A missing version keeps its saved reference. A missing or ambiguous source keeps the saved labels. No lookup rewrites the saved card.

If an older call has more than one possible number, check **Script → Wristband Numbers** and repair the link. An explicit Script repair takes priority. In Call Sheet, a selected matching cell can disambiguate repeated wording.

## Check printed calls, exports and saved templates

For staff with Playbook access, a linked Script row uses current Play Editor classifications and its approved personnel version. The practice keeps its wording, reps, notes, hash, manual defensive looks and assignments. An erased editor preference stays blank. If a source or version cannot be uniquely matched, output uses the saved Script fields. A template preview marks those rows **Script copy**. Matching a name alone never links a row.

**CSV** keeps the existing column order and the editor’s original down field, including multiple values in one cell. **Coaching packets** list those downs separately. **Table print, text and copied periods** use the same play type. A manual defensive look takes precedence over practice preferences on packet cards.

**Period and Day Templates** show planned reps, run/pass counts by call and up to five calls with their classifications. Opening a template does not update the stored library. Inserting a period gives each row a separate copy of its assignments. Loading a Day Template still starts a new draft.

## Read a Smart Script preview

For staff with Playbook access, Smart Script, period totals and the timeline use the current linked call and approved personnel version. A Script-only or unresolved row retains its saved fields for sorting. It cannot establish Game Plan membership or teaching status. Saved practice records stay intact.

**Down Progression** gives points only for a declared match. A call marked for second and third down can earn either bonus. An unmarked play can still land in the third slot because the other sequencing rules also contribute. A slot never assigns a down. **Flow** shows the hit-chart direction. **R/P** uses the editor type. Option counts as a run, and aliases such as Pass and Dropback share a type for variety scoring.

**Plan & teaching** lists matching buckets and missing components where available. The period summary counts distinct matched versions and adds planned reps from each matching row. Reordering cannot add a missing call or check an Installation item. Use **To Period** for additional calls.

**Apply Smart Script** keeps the preview order and fills empty hashes and defensive looks. **Apply Preferred** fills empty fields without reordering. Both preserve manually entered values and stop if the practice or linked editor data changes during review.

## Review automatic fills

**Game Plan → Build Plan** requires Opener or first down for Openers. Situational picks need third or fourth down, a relevant field zone, or a specific situation such as Short Yardage or 2 Minute. Distance alone cannot qualify a call. Answers use the play type, positive matchup checks or pressure terms in Practice Blitz. Dead Vs remains a warning. A changed recommendation requires a fresh review.

**Wristband → Smart Fill** searches by the chosen situation. **Auto-Fill** uses the current library results. Both skip reserved write-ins and merged-away cells. If a call or card changes during review, open the preview again. The same protection applies when adding selected calls across cards.

**Call Sheet** player buckets distinguish starting shifts and approved personnel. A base call already in the bucket leaves its HAG version eligible.

## Trace a Scout recommendation

**Opponent Scout** shows the selected report across all situations. Each recommendation lists the front, coverage or blitz that matched the practice fields and how often it appeared. An explicit transfer can go to a different weekly plan. Check both names before confirming. The Playbook Scout filter follows the report you inspected while the selected report and active week remain unchanged.

**Game Plan → Build Plan** ranks calls using the active week’s saved film across all situations. The board badge and suggested Script periods use that opponent too. An absent report cannot borrow the first opponent or the last report browsed. A changed film sample invalidates an open review.

**Call Sheet → Smart Suggestions** shows the actual situation, matching snaps, total snaps and game labels. A second-down or third-down medium sample covers 4–6 yards. Long begins at 7. Editor rules control eligibility. Common opposing looks can reduce priority through Dead Vs. A missing sample leaves only the editor score. New Scout transfers to Game Plan and Smart Suggestions placements on the sheet retain the sample description in placement history.

Blitz rates use only snaps with a marked blitz field. **None** counts as a marked snap without pressure. A blank stays unknown. Look counts such as Cover 3 use the entire matching sample. Cover 3, Cov 3 and C3 match the same practice preference. Related defensive families alone do not establish a match.

## Check a call on the sheet

Open a call’s **⋯ → Why is this here?** to see its last recorded placement and check the current editor values. The original placement is unknown for older calls. Moving or copying a call to another category records the latest action. A hash change alone keeps the existing explanation.

**Dashboard → Call Sheet Cleanup** uses the selected opponent’s drafted calls, including hidden Game Plan buckets and excluding Holding. Opponent tags have a separate count. A coach-selected Game Plan destination is identified in the fill review.

**Smart Suggestions** starts with drafted matches. **Find More Plays** lists eligible calls outside the board. Both views require the editor fields to satisfy the category before scoring opponent fit. A Game Plan destination alone does not qualify a suggestion.

## Review Call Sheet placements

**Auto-Populate** previews the full Playbook, including plays outside the weekly plan. It adds missing matches to visible categories. Existing rows, notes, styling, dividers and hidden categories stay in place. A linked wristband can contribute passing calls to its designated category. Vision prioritizes new entries within the remaining capacity.

**Send Game Plan to Call Sheet** uses current linked editor preferences and type. A box name has no routing effect. A coach-selected destination in the box settings adds a visible target, including a manual category when explicitly selected. The preview identifies those destinations. Unmatched plays stay at the source unless you select a category. Append keeps existing placements. Replace clears the listed target categories.

Game Plan and Script Index Card previews show up to six matching groups. Restricted, unmatched and overflow calls remain at the source. Older saved sheets keep their existing placements.

## Audit Game Plan buckets

Open **Game Plan → Actions → Bucket Audit** for the selected board. Placed counts include saved personnel versions. Eligible and first-choice counts use current Playbook rows, including plays outside the weekly draft. Expand overlapping plays to see which visible rules compete. A rule with eligible plays and zero first choices is always outranked on this Playbook. It can still be useful for manual assignments.

- Automatic transfers check plan restrictions and use a linked current play when available. Unlinked transfers use the supplied snapshot. The first matching visible rule in board order wins. A configured bucket cannot receive a failed match by type.
- Without a rule match, Run, Pass, Screen, Quick, Play Action, RPO, Run Option and Movement accept their corresponding canonical type when visible and unconfigured. Option maps to Run Option. Remaining eligible calls go to Holding. Custom names and Call Sheet destinations never create a matching rule.
- Suggest targets the chosen bucket. A visible custom bucket without criteria offers manual picks. Smart Builder ranks recommendations for its own groups and respects plan restrictions, hidden groups and configured group rules. Loading the linked wristband remains a separate explicit transfer.

## Check a Builder variation

Offense Builder stars apply to a trimmed play name across formations. **Teaching** uses the same Installation component checklist as Game Plan for each individual variation. **Build shortlist** includes all variations under visible names and their exact declared answers. Choose each call explicitly. Saving creates a Playbook collection, leaving the active filters and Game Plan alone. A source ID follows a rename. A legacy call without one requires a unique match on formation, play name, type and personnel when saving. Recheck legacy collections after renames.

## Trace a Game Plan placement

Right-click a board call or open its **Actions → Why is this here?**. The latest recorded placement matches the bucket ID, source ID, season boundary and personnel version. Older and unidentified records stay unknown. Today’s automatic destination is shown separately for uniquely linked calls. A different destination can reflect a coaching choice, changed rule order or an editor update. The audit and explanation do not rearrange the plan.

Open **Game Plan → Actions → Placement History**. New additions, copies and moves record the call, time, bucket names and placement method on the board. Automatic routing can follow a bucket rule, fall back to play type or leave a transfer in Holding. The history follows saved plans. Loading a template with plays records fresh transfers. Opening an existing plan does not reconstruct older decisions. Use the board to check current membership after removals.

## Review Playbook classifications

Open **Playbook → Analytics → Classification Audit**. Use Current View or Full Playbook without changing Playbook filters. Each category counts plays, so one play may count in several categories. Search the findings by call, label, ID or message. **Edit Play** opens the source record. Saving or canceling refreshes the findings with your search, category and scope preserved. The audit never edits records automatically.

**Playbook → Analytics → Data Health** opens the same review across the full Playbook. The existing health score stays separate from the classification count. **Missing fields** lists all plays with missing critical data. **Aliases** explains recognized type and preference spellings, including Option → Run Option. Neither view counts toward All findings on its own.

- **Labels** flags blank or unrecognized types, conflicting types or base concepts for the same call, unsupported down values, down labels stored only in Situation, and subfamilies without a family. Custom terms and deliberately reused calls can be valid.
- **Constraints** looks for a different answer across the full Playbook, even when the report shows a filtered view.
- **Links** checks for missing, ambiguous or self-referencing targets, conflicting Opposite and Same As targets, and missing reciprocal links. Can is directional.
- **Game Plan** flags plays that would go to Holding and linked calls in visible buckets whose configured rules no longer match. It uses the selected opponent’s plan or the default buckets when no plan exists. Restricted plays do not count as unmatched. A coach can leave a manual placement in place.
- **Call Sheet** compares linked placements with current editor downs and distances. The report uses the loaded working sheet or reads its saved copy before the tab is initialized. It skips manual-only categories, dividers and calls without an unambiguous Playbook source. A difference can reflect a deliberate coaching choice. It cannot identify who made a placement or why.

Reviewing the audit does not open a draft, repair a link, move a play or change a stored value. Saving a correction follows the standard Play Editor workflow.

## Trace a constraint or complement

Enter one answer in each of **Constraint 1–3**. A slot matches another call’s complete Play Name, Base Play or One Word, ignoring case and extra spaces. Repeated references count once per source. For example, Boot matches a call named Boot or a play with Base Play Boot. Boot Right alone does not match Boot. Notes, tags and shared families cannot establish the relationship.

- The editor previews matching calls. The Playbook Constraint & Complement Map counts declarations in the selected scope and checks for answers across the full Playbook. Offense Builder lets you inspect matching call names.
- Game Plan Smart Builder suggests the answer for the Constraints bucket. A drafted answer must be a different source outside Holding. Saved snapshots keep their own fields. The Add action checks that the gap and candidate still exist. Calls with ambiguous transfer signatures require manual review.
- Script can prioritize a pair in either order. This does not write a reciprocal constraint. Call Sheet suggestion priority uses exact Core, Situation or Answer play tags.
- Opposite, Same As and Can remain separate editor links by ID. Constraint matching neither creates those links nor follows them to other calls.

## Trace a concept or group

The editor stores one concept in **Base Play**. A comma in this field stays part of the name. Case and repeated spaces do not create different concepts in Game Plan, Offense Builder or the Balance report. A blank Base Play leaves the concept undeclared.

Formation Type, Play Family, Play Subfamily and Series each accept multiple tags. In Game Plan, open **Filter → Advanced → Concept, families and series**. A call tagged with both Cross and Quick Game appears under either family. Selecting Cross as a family excludes Cross Field and calls that only use Cross as a series. Filters from different fields apply together.

Bucket info and Variety count each distinct tag once per linked Playbook source. Bucket percentages use distinct linked sources in that bucket, so overlapping tags can add up to more than 100%. The board preserves drafted copies. Analysis and preference filters read current Playbook values. Smart suggestions use explicit families for variety, falling back to the concept when a family is missing. These labels do not move a call.

## Trace a play type

Start with **Type** in the Play Editor. Matching reads the full label, ignoring case and extra spaces and treating hyphens as spaces. Saved labels, manual placements and existing snapshots stay as entered. Explicit box criteria and transfer destinations still apply.

| Editor type or alias | Default Game Plan box | Call Sheet type | Balance |
| --- | --- | --- | --- |
| Run, Base Run | Run | Base run | Run |
| Option, Run Option | Run Option | Run Options | Run |
| Pass, Base Pass, Drop, Drop Back, Dropback | Pass | Base Pass | Pass |
| Play Action, PlayAction, Play Pass, PA, P.A. | Play Action | Play Action | Pass |
| Quick, Quick Game | Quick | Quick | Pass |
| Screen, Perimeter Screen, Perimeter Screens | Screen | Screen | Pass |
| Movement, Movement Pass, Boot, Bootleg, Sprint, Sprint Out, Naked, Roll, Roll Out, Rollout | Movement | Movement Passes | Pass |
| RPO | RPO | RPOs | Separate |
| Tricks, blank or unrecognized type | Holding | No automatic type match | Separate |

A Screen can also match Perimeter Screens through its subtype, base play or play tags. Call Sheet checks count screens separately from throws. RPO appears in both Offense Builder browse filters and counts toward neither side of run/pass balance.

For the Call Sheet shot check, select **Shot Play** under Situation. Play Action alone does not imply a shot. Notes cannot assign a type, family or player touch. A family suggestion can still come from the call or base play when the editor has no family and the type agrees.

## Trace a third-down label

| Where it appears | What it proves | What to check |
| --- | --- | --- |
| Playbook · Call Sheet chip | The current sheet contains the source call. The chip shows the first category. | Open the workflow panel for the complete list. The Game Plan section separately lists actual buckets, including hidden ones. |
| Playbook · Game Plan filter | The call is on the active opponent's board, including Holding, or tagged for that opponent. | A tag can survive without a board assignment. A tag alone contributes no drafted reps or coverage. |
| Game Plan · bucket | A snapshot is stored in that bucket on the selected opponent's board. | Check the renamed bucket, Holding and hidden buckets. A saved plan and a working board can differ. |
| Game Plan · coverage tile or matrix | A linked call matches a current Play Editor preference. | Check the current down and distance. Rows of the matrix are actual buckets. Columns describe preferences. A tile opens drafted matches. Find More Plays shows matching calls absent from the board. Holding is excluded from both views. Hidden buckets still count. A repeated call counts once overall and once in each containing bucket. |
| Call Sheet · third and short | A call was placed manually or through a transfer or fill. | Full Playbook auto-fill includes plays outside Game Plan. Default 3rd and Short requires down 3 and Short distance. The 2 Down box stays manual by default. Custom criteria can change this. Check Why is this here? for the latest recorded action. |
| Script · GP badge | The call came from a plan when added. | The stored source tracks the original board and boxes. Moving a card later does not rewrite old practice history. |
| Scout recommendation | A play fits scouting evidence. | A recommendation is separate from a saved assignment. |

## Play Editor preferences

The Playbook row owns the preferences. Selecting 2nd and 3rd saves `2,3` for CSV compatibility. Both filters return that play once. Multiple values within one field are alternatives. Different fields must all match. For example, a Short play on 2nd and 3rd qualifies for both downs at Short distance. Short Yardage alone supplies no down or distance.

The editor shows preference matches for the active Call Sheet rules. It does not place calls. Play types, key player priorities and explicit Game Plan destinations can add other placements during a transfer. The weekly board, sheet and saved snapshots retain their own placements. A Script or Wristband play with type Run cannot borrow the Run box’s custom destination.

| Default routing | Evidence |
| --- | --- |
| Red Zone +20, +10, +5 | Fringe, Hi-RZ, Lo-RZ respectively, following the field zones in Vision and the coaching notes in Constraints. Green stays separate. |
| Goal Line | Goal Line field position, 5 and in. |
| Openers | Opener situation or legacy Opener type on the standard sheet. Motion alone can inform recommendations. |
| P and 10 | Explicit P and 10 or the standard neutral first-down rule. |
| G-B-O-T, Last Plays, 2 Point Plays | Explicit situation. |
| 7-on-7 Shot Plays and Two-Point Conversion | Explicit situations in new templates. Previously saved custom rules can still use keywords. |

[Preference helpers](../../js/utils.js) read comma, pipe, semicolon and slash separators and preserve original values until edited. New team terms become options after saving a play. A new term does not create a bucket. [Editor and filter tests](../../tests/specs/103-desktop-playbook-editor.spec.js) cover save, reload, independent down filters and zone placement.

## Which question is the code answering?

- **Which current play?** [Shared identity helpers](../../js/utils.js) use the source ID and season isolation boundary. `resolveWorkflowPlay` returns a current Playbook row. An ID-less legacy call needs one unambiguous match on the call fields. Different IDs, a missing linked ID and isolated-season calls cannot fall back to matching text. Preserve those copies for review. A fuzzy search result is insufficient evidence.
- **Where is it used?** `workflowLocationKey` compares source identity across stored copies, even after a rename. `buildWorkflowLookup` indexes those keys once per list. [Game Plan membership and flags](../../js/gameplan.js) use this for source-level filters. [Call Sheet](../../js/callsheet.js) also has `callSheetVariantKey` for version-specific wristband and drawer matches. A Playbook row can represent multiple approved versions.
- **What was planned?** [Plan Health](../../js/gameplan-health.js) reads the active board and the currently open Script. It excludes Holding, includes hidden buckets, combines repeated assignments of the same call and personnel version, and counts each matching Script row's reps once. A practice can belong to another week. Check the displayed name. [Playbook usage](../../js/script-storage.js) groups reps by source across versions, with separate current, week and season scopes.
- **What was taught or practiced?** [Installation](../../js/installation-render.js) checks individual components. The review lists missing ones. Without a checklist, coverage stays unknown. [Rep logs](../../js/play-readiness.js) are visible only under the admin grading permission and apply to the source across versions and practices. In Plan Health or Script → Workspace Tools → Manage → Review teaching, expand **Mark components taught**. **Save selected** adds the exact components to the shared checklist across all plays. It can start a new checklist. It leaves related base-play names, planned reps, grades and the health score alone. Unmatched copies cannot supply checklist choices.
- **What number should print?** Script respects an explicit repair link before the matching durable source and personnel version. Unnumbered legacy references can still resolve by unique wording. A Wristband flag in Game Plan expresses intent and does not assign a number.

## Boundaries and regression checks

Keep search, similarity reports, import repair and automatic placement separate from evidence of membership. Call Sheet auto-fill compares source, personnel version and Pre-Shift. It uses the full call for unresolved legacy copies. Board controls and older Index Cards can still reference content signatures. A signature alone cannot prove which current Playbook row owns a historical placement.

Run [identity cases](../../tests/gameplan-playbook-filter-contract.test.mjs) and the desktop specs for [teaching and cross-screen labels](../../tests/specs/153-desktop-play-readiness.spec.js), [coverage](../../tests/specs/60-desktop-gameplan-smart.spec.js), [wristband repair](../../tests/specs/144-desktop-script-wristband-controls.spec.js) and [board plus tag filters](../../tests/specs/101-desktop-playbook-filters.spec.js). Keep a same-name pair with different IDs, an old renamed copy, a missing source, ambiguous legacy copies, an isolated season, two personnel versions and a Holding-only call in the test set.
