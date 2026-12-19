# How BCOffense labels a play

Updated for v2224. Use this guide when a call looks assigned somewhere unexpected.

## Trace a third-down label

| Where it appears | What it proves | What to check |
| --- | --- | --- |
| Playbook · Call Sheet chip | The current sheet contains the source call. The chip shows the first category. | Open the workflow panel for the complete list. The Game Plan section separately lists actual buckets, including hidden ones. |
| Playbook · Game Plan filter | The call is on the active opponent's board, including Holding, or tagged for that opponent. | A tag can survive without a board assignment. A tag alone contributes no drafted reps or coverage. |
| Game Plan · bucket | A snapshot is stored in that bucket on the selected opponent's board. | Check the renamed bucket, Holding and hidden buckets. A saved plan and a working board can differ. |
| Game Plan · coverage tile or matrix | A drafted snapshot matches a preferred situation. | Check the saved down and distance. Rows of the matrix are actual buckets. Columns describe preferences. Clicking a tile also filters the library, which can show additional unassigned calls. |
| Call Sheet · third and short | A call was placed manually or through a transfer or fill. | Full Playbook auto-fill includes plays outside Game Plan. Default third-and-short categories accept either third down with short distance or the Short Yardage situation. Custom criteria can change this. There is no per-cell audit trail identifying the original action. |
| Script · GP badge | The call came from a plan when added. | The stored source tracks the original board and boxes. Moving a card later does not rewrite old practice history. |
| Scout recommendation | A play fits scouting evidence. | A recommendation is separate from a saved assignment. |

**Example.** A play marked Short Yardage without a preferred down can land on a third-and-short Call Sheet after auto-fill. It will not increase the Game Plan third-and-short tile merely because it is on that sheet. The tile needs a drafted entry with both preferred values. A single drafted entry can match several situations. Each bucket placement counts toward coverage, while teaching counts the same play and personnel version once.

## Which question is the code answering?

- **Which current play?** [Shared identity helpers](../../js/utils.js) use the source ID and season isolation boundary. `resolveWorkflowPlay` returns a current Playbook row. An ID-less legacy call needs one unambiguous match on the call fields. Different IDs, a missing linked ID and isolated-season calls cannot fall back to matching text. Preserve those copies for review. A fuzzy search result is insufficient evidence.
- **Where is it used?** `workflowLocationKey` compares source identity across stored copies, even after a rename. `buildWorkflowLookup` indexes those keys once per list. [Game Plan membership and flags](../../js/gameplan.js) use this for source-level filters. [Call Sheet](../../js/callsheet.js) also has `callSheetVariantKey` for version-specific wristband and drawer matches. A Playbook row can represent multiple approved versions.
- **What was planned?** [Plan Health](../../js/gameplan-health.js) reads the active board and the currently open Script. It excludes Holding, includes hidden buckets, combines repeated assignments of the same call and personnel version, and counts each matching Script row's reps once. A practice can belong to another week. Check the displayed name. [Playbook usage](../../js/script-storage.js) groups reps by source across versions, with separate current, week and season scopes.
- **What was taught or practiced?** [Installation](../../js/installation-render.js) checks individual components. The review lists missing ones. Without a checklist, coverage stays unknown. [Rep logs](../../js/play-readiness.js) are visible only under the admin grading permission and apply to the source across versions and practices. The review does not save, migrate, grade or change the health score.
- **What number should print?** Script respects an explicit repair link before the matching durable source and personnel version. Unnumbered legacy references can still resolve by unique wording. A Wristband flag in Game Plan expresses intent and does not assign a number.

## Boundaries and regression checks

Keep search, similarity reports, import repair and automatic placement separate from evidence of membership. In particular, `csPlayKey` groups similar calls for duplicate detection and auto-fill. `_gpPlaySignature` still underlies board selection and some transfer operations. Neither proves which current Playbook row owns a historical placement. Changes to those write paths need separate duplicate, save, undo and restore tests. This pass does not rewrite existing assignments.

Run [identity cases](../../tests/gameplan-playbook-filter-contract.test.mjs) and the desktop specs for [teaching and cross-screen labels](../../tests/specs/153-desktop-play-readiness.spec.js), [coverage](../../tests/specs/60-desktop-gameplan-smart.spec.js), [wristband repair](../../tests/specs/144-desktop-script-wristband-controls.spec.js) and [board plus tag filters](../../tests/specs/101-desktop-playbook-filters.spec.js). Keep a same-name pair with different IDs, an old renamed copy, a missing source, ambiguous legacy copies, an isolated season, two personnel versions and a Holding-only call in the test set.
