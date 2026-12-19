# BCOffense Architecture

Last updated: 2026-08-04

This document maps the current wiring of BCOffense and records the cleanup work
that would make the app feel faster and more professional. It is intentionally
implementation-facing: use it before large refactors, media changes, quiz work,
or startup changes.

## Runtime Shape

BCOffense is a single-page PWA with no build step. `index.html` loads every CSS
and JS file with `defer`; all JavaScript shares the global scope and execution
order matters. Adding a JS or CSS file means updating both `index.html` and
`sw.js` `LOCAL_ASSETS`.

Primary runtime layers:

- `index.html` owns all tab markup and modal shells.
- `css/*.css` is split by product area plus shared base/layout/components.
- `js/storage.js` owns compressed localStorage, IndexedDB playbook storage,
  migrations, backup, and restore.
- `js/play-images.js` owns local diagram IndexedDB storage, smart diagram
  rendering, and R2-backed player diagram publish/load.
- `js/play-clips.js` owns R2-backed video clips, silent clip upload, manifest
  reads, loop video configuration, and the clip signature index.
- `js/media-inventory.js` owns the cross-media inventory report for diagram
  storage, remote clips, signals, player-visible scripts, and quiz readiness.
- `js/signals.js` owns component-level signal records and resolves signal clips
  from playbook fields.
- `js/script-render.js` owns Practice Script rendering surfaces.
- `js/script-quiz-state.js` owns the Quiz runtime state and immutable
  configuration, loaded immediately before the Quiz runtime.
- `js/script-quiz.js` owns the quiz engine, quiz hub, signal games, and coach
  setup UI. `js/script-quiz-progress.js` owns player/coach attempt summaries
  and weak-area aggregation; `js/script-quiz-leaderboard.js` owns reusable
  leaderboard-list presentation. Preserve this load order and delegated public
  actions when splitting further.
- `js/workspace-scope.js` fixes each document to its team/season storage.
  `js/workspace-tab-coordinator.js` owns single-tab admission and writer
  coordination; `js/workspace-sync.js` owns the shared save/publish queue.
- `js/cloud-sync.js` owns team workspace publish/update, activity log, recovery
  sync, and player readiness checks.
- Cloudflare Pages Functions under `functions/` provide auth, backup sync,
  images, clips, leaderboard, notifications, and discussion APIs.

## New Season Release

**Admin Settings → Seasons & playbook carryover → Create new season** archives
the published workspace and player release, carries only the selected roster
IDs, and starts an empty playbook. Review and typed name confirmation are
required. The browser durably saves its request before submitting; uncertain
responses retain that exact request for retry. Creating a season requires an
administrator, the `season-v1` workspace protocol and explicit
`preserve-and-reattach` media policy. Deploying the code or its migrations
does not create a season or reset data.

If an earlier video operation is still registered, first-season creation pauses.
Keep the originating browser's data and the saved request. A persistent hold
requires an operator to verify the operation ended, not merely that the record
is old. After resolution, use **Create new season → Resume** in the same browser;
do not import a local-work review export or start a separate transition.

The new workspace opens at `?seasonTeam=…&seasonId=…`. Its localStorage,
IndexedDB, upload caches, locks and recovery journal have immutable
team/season names. Restore, clear and compaction operations use that same
namespace. Existing tabs retain their old stores rather than being relabeled
or cleared. Server season/revision checks reject their stale publishes and
uploads. Verified staff startup redirects into the current namespace; a
foreground change offers a separate current-season tab instead of replacing
unsaved work. Player caches and session credentials keep their separate
existing isolation rules.

The top-left header shows the season above the team name. The original workspace
is the **2026 Season**, not the device's calendar year. Named workspaces use the
year in their saved season name (or the full name if it has no year). Staff use
the open workspace's identity; players use the season of their applied release.

**Import previous plays** selects individual archived calls. The import
compares the reviewed playbook before saving, gives each copy a fresh play
and media identity, and removes former roster assignments. It neither
attaches archived diagrams/videos nor overwrites existing calls. New uploads
first publish their target play or signal, then send the authenticated
team/actor and exact season/revision to the media endpoint.

Migration `0043_season_legacy_media_retention.sql` performs the first
cutover inside the transition transaction. It requires drained registered
legacy writers, freezes KV writes and opens a new, empty D1 live clip catalog.
Old KV references and R2 objects remain recovery evidence; late old-deployment
KV writes cannot enter the new catalog. This is **not** a claim that legacy
videos were completely inventoried or certified. Historic automatic media
reattachment and reviewed-copy prototype routes remain disabled. New-season
uploads use the season-fenced D1 authority, while recovery inventory labels
retained legacy references explicitly.

The release gate runs real SQLite/API tests and the complete Chromium/WebKit
browser flow: creation, returning roster, empty coach startup, stale-tab
isolation, reload, selective import and fresh diagram/video uploads. Desktop
coverage also cancels a beforeunload prompt and confirms that the original
document remains writable. Production schema preflight requires the
retention table and its cutover/immutability triggers.

## Season Foundation and Recovery Prototypes

The sections below record the earlier foundations and inactive recovery
prototypes. The release contract above supersedes their former rollout gates;
loopback-only destructive handoff and reviewed-media-copy helpers are not
used by the public creation/import workflow.

**Admin Settings → Seasons & playbook carryover → Plan without changing data** is a
read-only rehearsal against the published team workspace, not the device's
unsaved edits. Name the outgoing season on the first transition, name the new
season, and choose returning roster members by ID. Start with zero plays;
optionally select plays from the ending season for a later carryover. Lists
support search, paging and selecting all matches, not just the visible page.
Existing archived-season import previews use the same picker.

The downloadable `bcoffense.season-plan/v1` file contains the proposed
transition inputs, selected eligible play references and skipped row reasons.
It is **not** a backup, a signed authorization or an importable workspace.
Reopening it revalidates the signed-in administrator, team, season, both
published revisions, roster IDs and archived-row candidates against the current
published source. A final read checks both heads again before downloading.
Neither action starts a transition, creates a hold, saves the playbook, or
attaches media. In the isolated integration test, the real transition consumes
the plan's names and roster IDs; an independently hydrated device tests
selective import from the resulting archive without clearing the originating
device's recovery hold. A separate loopback rehearsal finishes the originating
device's handoff, adds and publishes its first play, then reopens the app and
brings back just the selected archived play. Imported plays still have their
own review hold; their former player names and media do not carry over.

Migration `0033_season_workspace_foundation.sql` adds team-scoped season
records and pins archived records to an existing immutable workspace/release
pair. Migration `0034_season_player_history_foundation.sql` adds team-scoped
season attribution for quiz sessions and attempts, rewards, and stickers.
Settings retain a read-only archive preview alongside the released selective
import action. Neither preview nor import automatically attaches old media.
The import planner records the archived workspace revision and selected row
index along with the source ID, so a later review can find the specific row
even when legacy IDs are duplicated. The archive route checks that its bytes
match that revision. This reference is not proof of media ownership and does
not authorize attachment; each file still requires explicit coach review.
An inactive import application connects that planner to the local playbook:
it checks the authenticated context, current season and paired heads, archive
revision, and matching local workspace before recording the exact playbook
preimage and planned additions with a review hold in one ledger transaction.
It rechecks the head, active playbook and hold before a playbook
compare-and-swap. A failed or interrupted write retains both the plan and hold
for review, without an automatic retry or publication; successful writes also
retain the hold. Existing recovery records or pending work block imports, and
an import record blocks new transitions. Normal ledger clearing and Clear All
refuse these records. The playbook and ledger are separate databases, so this
is a recovery protocol, not an atomic transaction across both stores. It does
not update the active in-memory playbook, resolve the hold, or attach media.
No UI calls it: the caller must provide verified reads and the still-incomplete
session/writer barrier, and the Clear All precheck remains non-atomic.
An inactive import recovery preview compares the actual IndexedDB playbook to
the recorded preimage and planned import. After explicit local-only consent,
recovery can complete the original plan with the same IDs or restore the
preimage, but refuses divergent work, changed journals, stale previews,
unsaved in-memory playbook edits, and moved server heads. It saves the reviewed
playbook and recovery phase before another compare-and-swap. An interrupted
recovery remains blocked for manual review; the hold and both playbook
snapshots remain even after success. This is not a full backup, does not update
the in-memory playbook or publish, and requires the same exclusive writer
barrier, authenticated head reads, and eventual hold-resolution workflow.
Inactive browser adapters now connect import and recovery to the actual
archive and canonical workspace routes. Each read binds the expected team and
staff actor and requires the server's current workspace-edit permission;
client session and permission changes also abort the operation. Import reads
request a read-only workspace projection, rejecting a legacy projection that
still needs repair rather than allowing a read to initiate a server write.
Canonical full reads verify that object size and checksum match the immutable
revision, not merely the stored checksum metadata. These checks do not make a
head read atomic with a later local write, and the adapters still require the
unimplemented exclusive writer barrier. They do not enable any UI or release
the review hold.
The play editor selects key players by roster ID while keeping the existing
name fields for Call Sheet and other consumers. Unlinked legacy names are
preserved until changed; CSV export retains names, not roster links, so those
names require explicit relinking after CSV import.
Editor save and delete keep the current form open on an uncertain coordination
result. They do not replay old snapshots over newer edits, and close/reset only
after the tracked operation is confirmed and the original form is unchanged.
A confirmed save with a changed form requires review; pending new-play media
is not attached automatically in that case. These local protections do not
replace a complete writer barrier or recovery workflow.
Archived diagram review also allows an explicit local download after visual
inspection. Downloading does not verify ownership, attach, or publish media.
Archived video review is read-only and requires a captured catalog reference,
an upload receipt, and matching object bytes; legacy entries without a receipt
require manual recovery. A receipt establishes integrity, not play ownership.
Previewing a video does not attach or publish it.
New records are attributed to the active season; a verified attempt follows
its quiz session's season. Leaderboard queries use the active season, or
unassigned history when no season exists. Existing history is not automatically
backfilled. Neither migration creates seasons, resets data, or archives
discussion history or media. A season transition must atomically assign the
existing records before changing the active season.
Migration `0035_season_transition_transaction.sql` provides an internal,
single-statement transition primitive: it checks both current heads, archives
the previous season, captures that team's diagram pointer metadata, attributes
unassigned player history, creates the next season, and moves the paired heads
atomically. Snapshots preserve pointer evidence, not proof that an R2 object
exists or belongs to any particular play. The media-health worker excludes
snapshot references from cleanup candidates; its separate deployment must be
coordinated after the migration and before any transition is enabled.
The internal `createSeasonTransition()` now builds the new workspace and
player release from checksum-verified current bytes, stages and verifies both
immutable objects, and commits the transition with an atomic season and paired
head check. The isolated flow test exercises this path rather than inventing
candidate revisions in the fixture. Migration `0040` adds an immutable,
team-scoped transition receipt: the internal caller supplies a stable UUID,
and a retry with the same request can recover the committed season after a
lost response. Reusing the ID for a different request fails. A receipt proves
that transition happened, not that its season is still current; a client must
reload the actual head and must durably retain the request ID before sending.
An internal HTTP adapter and browser transport now exercise this path with
session-derived team and actor identity, staff edit permissions, bounded JSON,
and stable retry IDs. Canonical workspace requests with an expected-team header
also reject a changed team session. The adapter returns an uncertain result
when a transition cannot be confirmed, so a client preserves its hold and
reuses the request ID. The public season POST now uses this adapter with
mandatory protocol and media-policy checks; older clients receive 428.
An inactive device-side recovery path now saves the exact transition request
and a publish-review hold in one IndexedDB transaction before calling its
injected transport. A retry reuses that ID, records a matching receipt, and
reads the actual current head instead of assuming the receipt is current.
An inactive local-application helper now requires the archived workspace to
match the device's canonical fields and the current season and paired heads to
match the receipt. Before the guarded restore, it saves the canonical device
preimage and an `applying` marker alongside the unchanged hold in one ledger
transaction. It checks the head and journal again and verifies the restored
fields; interruption or partial failure retains the preimage and prevents an
automatic retry. The hold and receipt remain in place even after success.
An inactive local rollback can preview the saved preimage and current device
workspace, then restore the preimage only after explicit confirmation that the
server transition remains in effect. It rejects a stale preview or changed
journal and atomically saves the current canonical workspace before writing
the rollback. Both snapshots and the hold remain after rollback or failure;
an interrupted rollback requires further recovery rather than an automatic
retry. These operations rely on the same not-yet-active session and writer
drain gate and do not reset the server or clear the review hold.
The inactive browser transition transport requires a synchronous drain
assertion and rechecks it with the authenticated editor session around the
request and head read. An internal application adapter reads the actual
authenticated, checksum-verified archive and read-only current workspace,
and requires the same staff actor who started the transition. A loopback
browser test joins the real transition and read handlers to local application,
including a lost response, changed actor, and corrupt archive. The test uses
the prototype tab lock, not a complete writer barrier. A request or storage
transaction already issued can still finish after a loss is observed.
An inactive handoff preview checks the applied transition and unchanged hold,
authenticated current heads and workspace, local canonical fields, stored
team/season/revision markers, and the hydrated in-memory playbook. It rechecks
the current workspace and the hold before returning the saved preimage. Its
browser adapter also rejects a changed actor or a latched unjournaled edit.
This is only a point-in-time review: it neither writes those markers nor
hydrates the app, proves a lossless barrier, releases the hold, or authorizes
a later finalization. Selective imports remain blocked while the transition is active.

The **isolated cold handoff** runs before loading the app, on `127.0.0.1`
only. The original administrator must still have the exact archive, current
season and revision pair, a matching canonical workspace, and an unchanged
transition and hold. Other clients, pending writes, saved drafts, uploads,
messages or recovery evidence block completion; none are discarded. The
finisher advances the local season markers, then atomically checkpoints the
old workspace, receipt and hold under the new team/season before retiring the
active journal entries. A failed checkpoint leaves both entries available
for retry even if the device markers already advanced.

After reopening, a matching checkpoint enables **Add your first play**.
Opening and saving recheck the session, season, revision and journal. The
explicit edit can queue after first paint, not during a critical restore;
other empty devices retain their CSV-first behavior. A completed checkpoint
is evidence, not a blocking transition or an instruction to roll back.
The browser test owns the isolated origin and accounts for every client.
**Production lacks that admission guarantee**, particularly for older or
already-open tabs. No deployed action invokes the finisher or enables reset.

The preimage excludes drafts, media, upload queues, credentials, and
player-private data; it is not a full device backup. The restore does not update
season-origin settings or reload the app. It requires synchronous session and
writer-drain assertions and authenticated, integrity-checked reads supplied by
its caller. Those prerequisites do not yet exist as a complete production gate,
and the server head can still move immediately after a read.
Existing pending journal entries block preparation, and normal ledger clearing
and Clear All refuse an existing transition.
The Clear All precheck is not atomic with later deletion, and other writers,
older clients, startup, and in-flight requests are not completely drained.
No route or UI invokes this path: recovery and hold resolution, a lossless writer drain, complete
media cutover, verified media attachment, stale devices, and unsynced work
still need protection before it is safe to expose.
Migration `0038_clip_legacy_writer_barrier.sql` registers each complete legacy
clip upload, delete, or admin migration before it reads or modifies KV. A
team's control moves from open to draining and then frozen only after its
registered requests finish; a transition requires a frozen, empty barrier.
Registrations do not expire automatically: if a request crashes, operators
must establish that it has finished before resolving its record. Starting an
active season also fails while a registered legacy writer is in flight.
Old deployed versions do not register, and a completed KV write can still be
invisible to another reader. Therefore the released preserve-and-reattach
cutover does not import KV into live D1 authority or claim a complete archive.
Once frozen or a season is active, legacy video writes are blocked and
affected uploads stay on the old device for review. Each legacy write adds
one D1 admission and one completion write. New uploads use the separate
season-aware D1 path described above.
Legacy diagram and admin recovery requests preflight the active season and
reject unscoped writes after a season starts. Idempotent upload and
delete responses recheck both the season and pointer in a single D1 read; the
database trigger blocks a transition racing a pointer mutation. A missing
immutable R2 object is restored only with an atomic create-if-absent condition,
so a concurrent restoration is not overwritten. Rejected direct uploads are
retained as blocked device outbox entries, even without known origin. These
checks do not authorize a season-aware upload, prove archived media ownership,
or stop old deployed code from creating retained R2 candidates. Migration
`0037` remains a prerequisite for the released season-aware upload path.
The season diagram commit helper verifies the current immutable
workspace bytes and requires exactly one explicit playbook media ID. Its
receipt also compares the workspace head at the same D1 commit point as the
season and prior diagram version. The caller must supply the workspace revision
associated with the upload instead of silently adopting a newer head. Derived
legacy IDs and hidden plays also count when detecting target collisions.
A missing, corrupt, ambiguous, or changed workspace blocks the write. This is
target membership, not proof of media ownership or job origin; callers must
still authenticate the team, establish the job's origin and expected revision,
and verify uploaded bytes. A new play must reach the canonical workspace before
its diagram can be authorized. No runtime route uses this helper.
The inactive reviewed-diagram copy helper joins an imported current play to
the exact archived row, checks both immutable workspaces and the archived
diagram bytes, then copies that file to a new immutable target key. Migration
`0041` atomically records the review details and creates the season-fenced
diagram pointer only if the target has no diagram and both heads are still
valid. Competing or stale copies do not replace an existing diagram; failed
attempts can leave unreferenced R2 candidates, which must be retained for
recovery. The archive preview supplies the file version and checksum for a
future confirmation. The receipt is an audit of caller-supplied confirmation,
not independent proof of human review or media ownership. No route invokes
the copy helper: authenticated confirmation UI, durable retry/recovery after an
uncertain response, import and publishing coordination, and the remaining
season cutover protections must be completed before exposing it.
The diagram outbox now retains the device's revision evidence captured with the
image selection, rather than recapturing it on retry. Older jobs may lack it.
This is not proof that local unsaved edits match the revision; it is not yet
sent to or enforced by the upload route. New-play publication and explicit
review are still needed before the evidence can authorize any upload.
The internal transition temporarily gates all other workspace-head inserts and
updates once an active season exists. This prevents a stale device from
republishing the old workspace, even after fetching the new head. An internal
write receipt can atomically check the originating season and both workspace
heads before moving the paired pointers. The normal workspace route uses this
season-aware commit path when the client supplies an origin and both heads.
Older clients are rejected once a season is active. The admin player-release
rebuild verifies the current workspace bytes and uses the server-read season and
both heads for its atomic commit; it does not fall back to a raw KV backup when
a canonical head exists. Historical script, Index Card, and raw backup writes
remain blocked in active seasons until explicit season-aware recovery is
available. Their read-only history or backup access is unchanged.
Canonical workspace reads include the active season alongside the head, and
the device journal retains the season associated with an applied workspace.
Unknown legacy origins stay unknown; mixed-origin journal entries are kept
local for review. A foreground publish checks the remote season before
rebasing, including on an ETag hit, and blocks mismatched or unverified edits
after a season starts. The request also supplies the originating season and
observed release head for an atomic server check, so a transition racing a
normal publish cannot carry old work forward. A blocked staff device can
review and explicitly download a local-only, non-importable review file with
its saved canonical workspace, saved drafts, and available journal provenance.
It never publishes, discards, or changes the journal. Team identity must be
known and match the signed-in team; unavailable journals and uncertain or
mixed season origins are labeled unverified. The file excludes unsaved screen
edits, media bytes, and upload queues, and is not an atomic cross-tab snapshot.
Malformed or unsupported pending-journal records block automatic publication
and cannot be replaced or cleared by normal journal mutations; review labels
their provenance unverified and keeps the original record for recovery.
If recording a local edit fails, that team's current tab retains an
unjournaled-work error even when later journal reads or writes succeed.
Publishing and acknowledgements in that tab stop, and the app attempts to
persist a review hold; subsequent edits also carry the hold. A failed hold
cannot protect other tabs or survive reload, and a request or acknowledgement
already issued may still commit. Keep the device and tab open for review.
Each pending journal lifetime receives a random identity, and a publish may
clear only its exact identity and generation. Older records acquire an identity
transactionally before use. This prevents a delayed acknowledgement from
clearing a newly recreated journal with the same generation. Older running app
versions do not honor this identity and must be drained before relying on it.
For an active season, a pending journal must also have the same base workspace
revision as the server head before publishing; a changed or unknown base is
held for local review rather than automatically rebased. This is intentionally
conservative: a publish that committed but lost its local acknowledgement, or
new edits arriving during a publish, can also require review. The base is
device-recorded evidence, not proof of an atomic snapshot, and this check
does not protect writes that were never journaled or stale edits made after
another tab advanced the shared revision marker. A manual publish without a
pending journal must match the device's recorded revision in an active season;
an unreadable journal blocks manual publishing in every season so a hold
cannot be bypassed.
Keep the original device and data until a complete recovery workflow exists.
Media writers and other workspace commit routes still need authorization, so
the transition must remain unavailable.
When a publish detects a season or revision conflict, it transactionally marks
the team journal for review and advances its generation, or creates a
review-only record with no pending areas and an unverified origin. Later edits
retain the hold, ordinary acknowledgements cannot clear it, and current-version
tabs re-read it before publishing or retrying queued media, even after a
shared-device team switch. A hold found during a publish is also checked before
reporting completion; a request already sent may nevertheless have committed.
If the journal is unreadable or the hold cannot be written, the coach is warned
that the hold is not durable and publishing and queued media retries pause in
the current session. A later successfully journaled edit records the session's
hold. No review-and-clear workflow exists yet. The hold does not fence other
workspace routes, old clients, other devices, or a request already past its
check. It cannot replace the released namespace isolation and server-side
season authorization.
Staged device recovery requires a reliable playbook read for its local
snapshot and a confirmed IndexedDB playbook write during restore. It checks
the team session and rechecks the workspace around snapshot creation; changed
data requires a fresh preview. A workspace known to belong to another team
cannot be captured or rolled back under the current team. Failures are shown
rather than reported as successful, and a partial restore keeps its season
origin unknown. Undo also saves the current canonical workspace as a separate
local snapshot and checks it again before replacing it, retaining the target
snapshot during routine pruning. This can preserve edits made after recovery,
but does not preserve drafts or media and does not exclude a concurrent write
after the recheck. These
checks do not make a snapshot atomic across browser stores or tabs; rollback
snapshots still do not record season origin or media, and must not be used as
a complete offline-edit recovery solution.
Portable backup import retains existing local diagrams without comparing their
contents and imports only missing keys in one IndexedDB transaction. Invalid
image batches or transaction failures do not partially import diagrams;
workspace data and diagrams are still separate transactions. Guarded restores
do not run whole-device storage compaction, which could otherwise rewrite or
remove unrelated local records. Normal startup maintenance is unchanged.
Portable imports do not import device-specific fields excluded from current
team backups, including credentials, drafts, upload queues, and player-private
data. If an older file contains them, the confirmation and completion message
list the omitted fields and ask the user to keep the original file for review.
A file with no importable team data is stopped without restoring it. Player
release caches may still be cleared as part of recovery. After confirmation,
portable import requires a stable matching team session and saves a local
team-workspace snapshot before changing data. It compares the fields to be
imported with the reviewed baseline and checks the workspace again after
saving. If snapshot storage is unavailable or the checks fail, import stops;
an already-saved snapshot remains in device recovery history. Snapshots expire
and are subject to the recovery history retention limit; they exclude media,
drafts, queues, settings, and season origin and are not complete backups.
New portable-import snapshots record the team fields included in the file.
Undo restores only those fields, including removing fields that did not exist
before import; it warns that later edits to those fields will be overwritten.
Snapshots without that field list retain the older whole-workspace undo
behavior and warn accordingly. An image-only import snapshot cannot undo
diagrams or modify unrelated team fields.
Portable imports clear
the device's season and revision markers before workspace writes; those markers can remain cleared if a later
step fails. An imported workspace has unverified provenance and should be
reviewed before publishing.
Current-version tabs use an origin-scoped Web Lock for team workspace publish
and backup recovery. If locking is unavailable those operations pause; if a
lock is held, another operation must wait or retry. This does not fence older
tabs, other browsers or devices, ordinary local writes, or requests that may
have committed after a timeout. Server revision and season checks remain
necessary, and the older localStorage lease is only advisory. Unknown origins
can still publish against a pre-season head; active seasons instead require
the exact season and revision. Portable import blocks when
the current tab reports an unsaved script, wristband, or playbook cleanup, or
has a play editor or scouting play open, and rechecks those states throughout
the guarded restore. It has no staged safety snapshot and cannot detect every
unsaved editor or work in another tab.
`node tests/season-transition-transaction.test.mjs` includes an isolated
in-memory scenario joining workspace planning, the D1 transition triggers,
archive reads, selective import planning, and the workspace/player-release
write path. It stages candidate revisions directly in the test fixture; it is
not a transition API, a browser pilot, or proof that media cutover and recovery
are ready for production.
The separate release tests now cover the public transition and media workflow;
this foundation test alone is not its deployment gate.
Migration `0036_season_clip_catalog_foundation.sql` adds an internal D1 clip
catalog with season- and revision-fenced immutable manifest versions. Once a
catalog is ready, a transition atomically pins its current versions, including
an explicit empty snapshot. The migration does not initialize or mark any
catalog ready. Migration `0043` instead authorizes a deliberately empty live
catalog without treating legacy KV as current-season media. Runtime reads and
writes use D1 after that cutover. Catalog checksums and pointers are not proof
that media bytes exist or belong to an archived play; importing a call never
imports its archived media automatically.
The inactive reviewed-video copy helper checks the exact archived play row,
manifest, upload receipt and bytes against an isolated imported play in the
verified current workspace. It appends to a checksum-verified current catalog
manifest without replacing existing videos, and creates a separate immutable
R2 object. Migration `0042` atomically records the review and commits the
manifest only while the archive, workspace, season, catalog epoch, and previous
manifest revision still match. The caller must persist a stable request ID and
the exact review before sending; retrying the same request recovers its receipt,
but that receipt does not prove the manifest remains current. Failed candidates
and original objects are retained. The preview response supplies the archived
manifest revision (URL encoded) and clip checksum; neither proves ownership or
human review. The public copy route is disabled. Hold resolution, complete
writer coordination, catalog cutover, and season-aware video playback and
publishing are still required.
An internal, unrouted request adapter now authenticates the reviewer, binds the
team and actor to the request, checks both workspace-edit and media-upload
permissions for managed coaches, bounds the JSON body, and rejects cross-origin
requests. Optional actor and media-edit checks are also available on archive
video reads. The inactive device recovery helper records the exact confirmed
review and a publish-review hold together before submission; retries retain the
same ID and timestamp, save a verified receipt, and compare the current
workspace, release and catalog heads. A receipt does not imply the copy is
still current. Competing work, a changed hold, account changes, and uncertain
results keep the record for recovery; Clear All and ledger clearing do not
intentionally erase it. These functions require a future caller to supply
authenticated transport, fresh head reads, and an exclusive lossless writer
barrier. The inactive browser transport now binds team and actor on every
request and uses a single-statement, authenticated D1 read of the season,
paired workspace/release heads, catalog epoch, and current target manifest.
An isolated browser fixture exercises the actual read and copy adapters with a
lost reply. The intended endpoint returns `503 BC_SEASON_VIDEO_COPY_NOT_READY`
for both GET and POST; the internal adapters are not publicly routed.
An inactive review UI accepts only an isolated imported play whose current
workspace and device playbooks agree, resolves its exact archived row, and
displays both play identities with one checksum-verified video. It warns that
the captured link may be wrong and requires playback and individual
confirmation. It rechecks the session, device playbook, workspace and catalog
heads, then passes the exact review to durable copy recovery. Cancellation,
unverified receipts, corruption, and changed context do not submit. The UI has no user entry point. Its inactive browser adapter now binds the same
staff session and team to authenticated current-workspace, archive, video,
catalog-head and copy requests, requiring workspace and media permissions.
Video reads validate response evidence and size, bound the stream, and check
the session while receiving it; the review also hashes the bytes it displays.
An isolated browser fixture connects the UI to the actual authenticated read
and copy handlers and tests changed credentials, revoked permission, and a
lost copy response. A future caller still needs a real exclusive writer barrier
and must handle recovery and conflicts; the public copy endpoint remains
disabled. Neither a receipt nor confirmation proves ownership, and these
checks do not automatically release holds or protect all device writers.
Migration `0039_clip_catalog_drain_guard.sql` requires the team's legacy
writer control to be frozen and its writer registrations empty before new
catalog commits or a new ready state. It does not validate or repair catalog
records created before the migration, fence older deployments, or prove KV
completeness, visibility, or media ownership. No cutover is authorized by
these checks alone.
Completed diagram and clip snapshots, including empty snapshots, cannot be
extended or altered after the transition commits. This protects the captured
references; it does not verify or reconstruct their underlying media.
Migration `0037_season_diagram_write_fence.sql` blocks direct diagram pointer
inserts, updates, and deletes once a season is active. Its internal receipt
atomically checks the originating active season and previous pointer version
before applying a change. The internal `writeSeasonImageManifest` and
`deleteSeasonImageManifest` helpers use that receipt and return a conflict
without changing a pointer when the season or version has moved. These helpers
do not establish authorization, job provenance, or verify R2 bytes; their future
callers must do so. They do not support pre-season writes. Existing diagram
routes and offline upload queues do not yet use them or retain a trusted season
origin; they remain blocked in active seasons. This is not a usable media
cutover or archived-media import, and season creation must stay disabled.
The browser media outbox serializes diagram queue replacement and uses a
per-generation check when completing, retrying, or removing a job; a late
result cannot clear a newer queued blob. Distinct video uploads are stored as
distinct jobs, and completed-job cleanup cannot delete a later replacement.
Video upload conflicts remain on-device for review rather than automatically
retrying a rejected upload. Uploads already known to require review enter the
outbox as blocked in the same transaction as their bytes, without an
intermediate retryable state. Routine workspace retries, including reconnects,
leave those blocked jobs untouched. A new diagram cannot overwrite an existing
blocked job in the same deduplication slot; both are held for review, and a
later successful upload does not clear a previously blocked job. Queue and
image-cache operations remain in separate browser stores and are not an atomic
cross-tab transaction.
New diagram and video jobs retain the device's observed workspace team and
season marker from before the upload attempt, when it matches the signed-in
team; otherwise their origin evidence is unknown. Different or unknown
evidence does not share a diagram queue slot, and unlinked legacy retry records
are not discarded to enforce mirror limits. Automatic retry now checks the
signed-in team, local workspace marker, and durable pending-work journal before
and after an upload. Unknown, mixed, or mismatched origins remain on the device
for review; temporary journal or session failures remain retryable. Upload and
health-receipt requests also bind their expected team to the authenticated
server session, preventing a request from following a changed team cookie.
Direct diagram and video uploads and removals, including signal videos, now
check the signed-in team's journal and session before sending and after a
response. A review hold blocks the change; an unreadable journal pauses it.
Selected uploads are retained in the outbox, blocked for a hold or uncertain
result and retryable if the journal could not be read before sending. If the
check fails after a request starts, the UI reports that the change may have
completed. Background legacy clip and signal migrations also check this guard
around requests and do not advance their local continuation after an uncertain
result. Their server routes do not enforce the captured team. These checks are
device-local and non-atomic: a hold can arrive after a check, and a request
already sent can commit. They do not prove ownership or fence another device,
an old client, other media routes, or server-side media writes.
For uploads with recorded origin evidence, diagram and video requests also
recheck the local marker immediately before sending, after asynchronous
preparation; a mismatch holds the file for review. This does not block a
first upload with unknown evidence, prove ownership, or prevent a change after
the request starts. Signal-video review captures that evidence when the file
is selected, rather than after preview and confirmation, and distinguishes
blocked uploads from retryable offline uploads in its status message. Play
editor video selections likewise retain the observed origin through labeling
and new-play save; the editor reports held and retryable jobs separately and
asks the coach to retain the original files if media attachment fails.
Play Editor diagram selection also captures the team, account, and season
evidence before image preparation. It checks that context before and after the
local save, and passes the captured season evidence through direct upload.
If the context changes, it stops uploading and asks the coach to keep the
original file. A local save already in flight can still have committed, and
an upload already sent still needs a server-side season fence.
These checks do not prove media ownership or atomically fence the server season.
Clip writes still use mutable KV, and old clients can omit the team header.
Staff can use Review held media in Settings to preview and download individual
blocked or waiting outbox blobs whose recorded team matches both their session
and this device's workspace. The chooser displays the device-recorded target
and season as unverified evidence; the download does not publish, remove, or
resolve the job, and is not a complete backup. A waiting job can still retry
separately. Files with unknown or foreign origins and
legacy queues are not exposed by this tool. Keep the original device until a
complete recovery path exists. Jobs still need server-enforced season fencing
before a transition is enabled.
Blocked diagram uploads are reported as needing review, not as automatic
online retries. Removing a diagram requires a verified team, no observed
pending upload for that target, and a confirmed cloud deletion, including
when a cached manifest says the pointer is absent. Failed checks and session
changes retain the local image. The queue check and deletion are not an atomic
cross-tab transaction; in-flight work still needs coordination before the
season transition can be enabled.
Pre-season diagram writes now replace untrusted pointer rows in one conditional
statement and do not recreate a missing pointer when an earlier version was
expected; retained R2 objects are never deleted.
Routine clip deletion and signal replacement retain R2 video objects and first
write a team-scoped, checksum-labeled manifest preimage to R2. Legacy preimages
are marked as such and do not establish media ownership. Retained objects and
evidence incur storage costs; neither is exposed by a recovery UI yet. These
observations are not an atomic season snapshot: KV reads can be stale and
concurrent writes can race. The D1 foundation does not resolve that existing KV
write path. Before release, verify that R2 lifecycle
rules do not expire retained videos or their manifest evidence.
Legacy play and signal migration now creates each destination only if absent
and verifies the observed source and destination bytes by SHA-256 before
changing a manifest. A conflicting or oversized source (over 25 MiB) is
reported for review; existing bytes are not overwritten. Equality and source
metadata do not prove ownership, protect against older deployments, or make
the subsequent KV manifest update atomic.
Play-clip migration scans one bounded KV page per request and persists a
continuation for a later startup; unresolved earlier items remain reported.
The entire request, including listing and workspace reads, is covered by the
legacy writer barrier. A frozen barrier rejects the request before it scans or
mutates media. Pagination and the barrier do not prove KV inventory completeness.
`GET /media/clip-migration-check?sig=...&id=...` is an admin-only, read-only
inspection of one team-scoped clip. It checks the upload receipt against the
exact R2 bytes and records an observed KV manifest checksum and R2 version.
Legacy, ambiguous, missing, oversized, and unverified objects require separate
reconciliation. The result is not proof of play ownership, an exhaustive
inventory, a migration, or a cutover authorization; KV can change or be stale.
`GET /workspace/seasons` provides staff-only, team-scoped archive listing and
checksum-verified workspace reads; it does not restore content or include the
separately stored history and media.
`GET /workspace/season-diagram` provides staff-only preview of an exact
captured diagram reference for an archived season. It requires a completed
snapshot and a canonical team-scoped key, then verifies R2 size, image type,
and SHA-256 before serving bytes. The Settings review chooser only uses media
IDs explicitly recorded in the archived playbook and labels the link
unverified; neither the snapshot nor a matching checksum proves the image
belongs to that play. Preview never imports, republishes, or alters media.
The internal `buildSeasonWorkspace()` planner prepares an empty playbook and
workspace with only the explicitly selected roster records, team name, and
portal logo/accent retained. It does not create a season, change login
accounts, write storage, or enable the blocked transition. The eventual
transition must treat omitted workspace keys as cleared rather than merge them
back from an older device.
Playbook IndexedDB writes settle only after their transaction commits.
`storageManager.setPlaybook()` can be awaited for confirmed IndexedDB
persistence; a fallback-only write returns false because an older IndexedDB
copy may still take precedence. Season imports must not report success on that
fallback or treat current media pointers as frozen historical versions.
The play editor waits for confirmed IndexedDB persistence before reporting a
save, completing a deletion, or navigating away. On failure it keeps the form open;
failed new-play saves can be retried without creating a duplicate. Editor
saves and deletions compare the playbook seen when the editor opened with the
stored playbook in the same IndexedDB transaction as the write. A mismatch
holds the form open and does not replace the stored or legacy copies.
CSV merge and replace also check the in-memory and stored playbook before
committing, and merge updates linked references only after the playbook commit.
Reference updates are separate writes and can still be partial; failures require
review. Player-visibility toggles and single or bulk category-cleanup edits
likewise stage and conditionally commit before updating the displayed playbook;
a conflict or failure is reported rather than claiming success. Data Cleanup
tracks its in-memory edits and conditionally saves them in batches; changing
views, opening the full editor, and closing flush pending edits first. Conflicts
and post-save discrepancies hold the view for review, with a session-bound
local review download that is not an importable backup. Retryable failures can
be retried with Done. Pending cleanup changes and active input warn on unload,
but are not durable: browser suspension or termination can interrupt the
debounce or IndexedDB write. These content checks are not a season fence; other writers still use
unconditional saves and can overwrite guarded saves afterward. The playbook
and sync journal are still separate transactions, and unsaved form content
is not a durable recovery snapshot.
Legacy playbook migration checks and writes the IndexedDB record in one
transaction, so it cannot overwrite a playbook another tab saved after the
initial read. After migration, a fresh IndexedDB read also checks that the
legacy copy still matches before removing it. A changed or competing legacy
copy is retained for review. These reads and the localStorage removal are not
atomic across tabs.
Startup and storage reload stage play-ID normalization on a copy, await a
conditional IndexedDB write, and stop hydration on a conflict or failure.
Reload also detects session, release-pointer, and in-memory changes during
the read or write. Player normalization compares and updates only the scoped
player-release record, without publishing or writing the coach playbook.
These checks do not fence old clients or make the release pointer, playbook,
other workspace keys, and sync journal atomic. Staged team recovery and undo
compare the snapshotted playbook in the same IndexedDB transaction as its
replacement, then recheck the session and affected localStorage fields before
replacing them. A competing playbook save prevents the restore; a later
conflict or failure can leave a partial restore and is reported for review
with the safety snapshot retained. The session is checked again after opening
the player-release cache and before clearing it, but that cache and session
state are not atomic across tabs. Portable backup import also checks the
session, open playbook and affected saved fields captured before confirmation;
when the backup includes a playbook, its replacement uses the same conditional
write. After confirmation and before changing workspace data, portable import
clears the local season-origin and workspace-revision markers and does not
import device-specific fields in the file; existing cloud settings and pending journal records
are retained. The markers may be cleared even if a later conflict stops the
import. This is not a publish fence: other tabs or in-flight publishes can
change identity concurrently, and unknown origin is still allowed against a
pre-season head. The portable-import snapshot does not make browser stores
atomic, detect unsaved work in other tabs, or cover image import, which remains
separate from workspace restoration. Automatic cloud recovery does not use the
portable import guard.
Portable backup import, staged recovery and undo, and direct or automatic
cloud recovery now register with the local tab coordinator until their writes
and follow-up settle. A protected operation is refused while they are pending,
and they stop before subsequent steps when they observe lease loss. A restore
already in flight may still commit after loss; the UI reports that the device
may be partially changed and retains any recovery snapshot. The registration
does not make the browser stores atomic, coordinate old clients or other
devices, or replace the separate team-workspace write lock. Recovery preview
alone does not hold a writer registration. After an uncertain staged recovery
or undo, the modal offers only Close, not a success or retry action.
The chosen future approach is to require a single cooperating current-version
app tab for backup imports and season changes. This is not implemented yet;
it must prevent new tabs from editing during the operation, and does not fence
older clients or other devices.
The inactive coordinator foundation in `workspace-tab-coordinator.js` uses a shared
lifetime tab lock and a separate admission lock: an operation holds admission
exclusively while releasing its own shared lock, attempting an exclusive tab
lock, and reacquiring its shared lock. A second tab makes the attempt fail,
while a new tab waits at admission. Isolated Chromium and simulated WebKit
tests cover basic success and failure cases; WebKit sometimes reported the
closed tab's lock briefly after closure, so a busy result must remain
retryable. Startup does not yet admit tabs through this coordinator. The app
must gate all startup and background callbacks on admission, and suspended or
restored pages must be handled and validated, before it can provide protection.
The inactive coordinator reports revoked shared and operation locks, refuses
further protected operations, and waits for the running callback to settle.
If reacquiring the shared lease fails after an operation, it also emits the
loss event and refuses further admission until reload. Its loss event is not
yet connected to app editing or background work.
Revocation cannot cancel writes already in flight, and a stolen admission lock
cannot keep another tab out.
Its inactive writer-registration API refuses a protected operation while a
registered write is in flight, and refuses new registered writes while the
operation holds or is acquiring its exclusive gate. A writer whose lease loss
has been observed finishes its callback but reports the loss instead of success.
Revalidation is also refused while a registered writer is in flight.
Manual team publishing and the complete automatic flush, including pending
journal acknowledgement, are registered writers. A busy gate defers automatic
work until the write-ready event, provided the same authenticated context is
still active. They check observed lease loss before later publish steps and
inside the acknowledgement transaction; an uncertain result is surfaced
rather than reported as success. A request already sent or an acknowledgement
already issued inside IndexedDB can still commit after loss. This local guard
neither fences other devices nor proves that the server did not commit.
The administrator-only player-release rebuild also registers as a local writer
through its request and response processing. It refuses a busy gate and
reports uncertainty rather than success if lease loss is observed after sending.
The server may already have rebuilt the release; this does not fence another
device or an older client.
An edit's asynchronous journal mutation now stays registered as a writer
until it commits, or until its failure and attempted review-hold write settle.
If lease loss is observed the journal is held for review; a transaction already
issued can still commit. Synchronous `storageManager.set()` and `remove()`,
storage migration, compaction, and playbook saves now refuse a busy or lost
coordinator before mutating data. If one is attempted during an exclusive
operation, admission, or observed lease loss, a current-tab conflict remains
latched. The operation reports an uncertain outcome, and later exclusive
operations, Clear All, portable import, and cloud recovery or undo are refused
rather than assuming blocked in-memory edits were saved. A blocked save also
requests the browser's unload warning even if other dirty flags are clear;
browsers may suppress that warning, especially on mobile. A later successful
save does not clear the conflict. The auth-session key is exempt so
logout and account changes can invalidate the protected operation; session
writes skip compaction. Normal saves still precede their asynchronous journal,
the conflict latch does not survive a reload, and raw localStorage writers and
other tabs/devices remain outside this protection. Named Script and Wristband
autosaves blocked by coordination show unsaved status and keep their in-memory
work; a failed handoff refuses to load another named record. While the
conflict is latched, their scheduled and lifecycle-flush autosaves remain
paused rather than writing into a potentially changed workspace. This is not
durable recovery: a reload can lose the unsaved work. Script Save, Copy and
Overwrite and Wristband Save, Save As and Overwrite also refuse while the
conflict is latched, including when a confirmation was already open; other
write paths and workspaces still require comprehensive fencing. The blocked
editor notice offers a manual JSON review download for the signed-in coach
or admin. It captures the current editor only, records unverified provenance,
and omits diagram and video files. It is not automatically saved, imported,
restored, or published; the coach must verify the downloaded file. A notice
from an earlier authenticated context cannot export after an account change.
Recovery for
all workspaces and a complete startup gate are still required.
The blocked-editor evidence foundation can append separate, device-only
Script, Wristband, and Call Sheet JSON records to the transactional journal.
Each record is bound to the current recorded team, actor, and role, has
unverified provenance, is never applied or published automatically, and
cannot be removed by routine ledger clearing or Clear All. Appends never
overwrite an earlier record; invalid JSON, unavailable storage, and session
changes fail explicitly. The same transaction scans all device evidence and
limits it to 100 records and 25 MiB of UTF-8 JSON, regardless of account.
When full, it refuses the new copy and retains existing records; a browser
quota may fail earlier. Invalid existing records block capture rather than
being discarded. The logical byte limit does not include IndexedDB overhead.
A session change after a transaction is issued can still leave an unconfirmed
record. Listing filters by the current recorded
actor, but browser storage is not a server-enforced access boundary. An
inactive capture entry point snapshots a currently dirty, coordination-blocked
Script or Wristband using the same editor data as the manual download. It
propagates storage and account-change failures and does not mark the editor
clean; later edits are not included. Both capture and manual download reject
unsupported editor data before cloning rather than silently dropping it.
A capture queue can serialize writes per editor and coalesce waiting
snapshots to the newest one. A superseded request explicitly reports that it
was not captured, failures are propagated, and queued snapshots are bound to
their original account; an account change after an issued write is reported
as uncertain. A captured snapshot does not prove subsequent edits were saved.
An off-by-default experimental hook schedules dirty editor capture after a
blocked workspace write or observed tab-lease loss and after subsequent dirty
edits, using a one-second debounce and five-second maximum
hold. Failures and a full limit retain dirty state and prompt for a manual
review download; account changes cancel pending timers and warn. This hook
does not cover all workspaces or writes, has no startup integration, and cannot
protect edits if the browser closes before a queued write completes. It must
remain disabled until admission, cross-device fencing, and recovery are ready.
Failed Call Sheet writes separately schedule automatic evidence capture: the
first attempt starts promptly and later attempts debounce with the same
five-second maximum hold. Copies contain only the failed records, not a full
backup. The Call Sheet Actions menu provides access to review and download
them for their recorded actor; the normal verified-removal and season
transition safeguards still apply. Capture is asynchronous and can fail, be
interrupted, or miss later changes, so the warning keeps the save retry
available and never treats evidence as a successful save.
Script, Game Plan, and Playbook sends initialize the saved Call Sheet before
building their confirmation and refuse the transfer if the destination has
pending writes. Confirmation rechecks the source, sheet, and account; transfer
Undo refuses to replace later edits. Failed writes retain their retry warning
instead of reporting a successful transfer.
Wristband sends and saved-wristband loading use the same destination checks.
Call Sheet imports into a Script period recheck both workspaces and the account,
skip structural rows and duplicates, and schedule the normal named-script
autosave. Unnamed scripts still require an explicit save.
A review flow lists the current actor's recorded copies with
type, capture time, and item count, and can download one as a review-only JSON
file. It rechecks the account across prompts and verifies that the record
has not changed before downloading. It can remove one selected record after
the user re-uploads a byte-for-byte matching download and explicitly confirms.
The delete transaction compares the current record and account again; a
session change after deletion is issued reports an uncertain result. The
verified file may still be lost later, excludes media, and cannot prove that
later edits were captured. Removal does not clear a current-tab conflict,
restore or publish work, or resolve other records. Admin Recovery Tools in the
loaded app now link to this flow. The link cannot run if app startup fails;
there is still no pre-shell recovery UI, automatic capture remains disabled,
and no startup admission gate or comprehensive recovery workflow is active.
This foundation does not prevent transitions for edits that were never
recorded or guarantee recovery. The inactive season transition, playbook import, and video-copy
preparation transactions now reject any blocked-editor evidence on the device,
regardless of its recorded team or validity. They recheck before irreversible
writes and before reporting completion. The same guard now covers local season
application, handoff readiness, local rollback, and import recovery writes.
Read-only rollback and import recovery previews remain available. If evidence
appears after a local write, the operation reports uncertainty and retains its
preimage or recovery snapshot and hold rather than marking completion.
Existing transition and video-copy
receipts can still be recorded and inspected if evidence arrives after a
request is sent; their holds remain for review. The check and preparation share
one IndexedDB transaction, but subsequent network requests and playbook writes
are not atomic with the evidence store: evidence may arrive after a check,
and an already-issued request or write may commit. These checks do not replace
the incomplete startup admission, cross-device fencing, or recovery workflow.
An inactive startup preflight acquires a shared tab lease before checking the
device journal for any season transition, import, video-copy, or blocked-editor
record, including records from other accounts and malformed records. It
propagates storage failures, rejects account changes and lease loss, and
revalidates the lease before returning. It retains the lease on a blocked
result. This is a point-in-time check: records may arrive after the scan, and
other local writes, older clients, and other devices are not fully fenced.
It is not called by startup and does not protect independent startup callbacks,
provide a recovery-only shell, or prevent already-issued writes. The coordinator
now requests lease revalidation when an admitted page resumes, but that hook
does not make the preflight an atomic writer barrier. Do not enable it as an
admission gate until those remaining boundaries are addressed. A journal open
that reports an IndexedDB upgrade blocked by another tab now rejects so the
preflight cannot mistake it for an empty journal. If that failed request later
reaches an upgrade, it aborts the upgrade; a later successful connection is
closed. A new open can be retried without losing existing records. This does
not guarantee a deadline for every
browser storage stall or fence clients that do not participate in the protocol.
Read-only dashboard, saved-script library/archive, player and quiz pickers,
packet builders, usage reports, mobile publish indicators, and media-inventory
paths call `getSavedScripts({ repair: false })`. They still normalize and
reconcile records in memory for consistent display, but do not persist repairs
or schedule player publish-status work. Script mutation and explicit publish
callers retain the default repair behavior. A browser regression exercises the
read-only surfaces against duplicate legacy records, verifies storage stays
unchanged and no publish timer is queued, then verifies a default read still
repairs the records. The startup media-ID backfill uses a non-repairing read,
tracks its local write as a workspace writer, and queues its cloud update only
after local persistence succeeds. Its failure is logged by the idle startup
callback. The background diagram-key scan now lets failures reach the startup
orchestrator, so a failed scan is retained as a failed startup task rather than
counted as complete. This removes known saved-script render-time writers and
tracks this backfill, but other startup callbacks, older clients, and in-flight
work still mean an unadmitted tab can write while a protected operation is
held; the admission gate remains incomplete.
`initApp()` also runs storage migrations and deferred compaction inside tracked
workspace-writer boundaries. Canonical startup pulls already route workspace
replacement through the tracked restore path. These boundaries do not start
tab admission; they enforce readiness only after coordination has been started.
Player account preparation now tracks its device-private cleanup and owner
write, and both cold startup and interactive login await it. Player release
replacement holds a writer across IndexedDB staging and localStorage updates,
rechecking the lease after staging and before changing the active release
values. A release must match the signed-in player's team and owner both before
staging and before localStorage commit; in-flight requests and deferred releases
are invalidated when the auth context changes. These additions also do not
activate startup admission.
The journal connection, schema constants, and recovery scan now live in
`workspace-recovery-ledger.js` so an inactive pre-shell prototype can use the
same implementation as `storage.js` without loading the app. Recovery scans
walk the metadata store and match literal key prefixes instead of relying on a
sentinel upper bound, so malformed suffixes cannot sort outside the scan. A
browser-only test fixture checks recovery before loading any app scripts and
again after fetching the shell, then reuses the same connection across the
document rewrite.
This fixture is not deployed or connected to the entry point; it has no
recovery-only account UI, and a record can still arrive after its final scan.
It does not fence unadmitted or older clients, other devices, or in-flight work.
Legacy playbook migration is registered from its first database mutation until
verification and legacy-copy cleanup. It refuses a busy gate and preserves the
legacy copy if lease loss is observed, though an issued transaction may commit.
Clear All is registered from confirmation through its local and journal
deletions; observed loss stops later steps and the UI reports that deletion may
be partial. Database deletion errors no longer report success. Its precheck
still cannot atomically fence other tabs or older clients from creating a
recovery record after the check.
`storageManager.setPlaybook()` is now tracked from before its first side effect
through its IndexedDB result and local follow-up. Before admission is started,
tracking does not reject normal saves; starting admission while a tracked write
is pending fails retryably, allowing that writer and any nested work to finish
before admission is retried. Once admitted, protected operations reject concurrent tracked
saves, whose existing callers must retain their work on failure. This does not
track direct playbook restore writes or all cloud work triggered by a save.
A tracked save checks for observed lease loss
after opening its database, inside guarded compare-and-write callbacks, after
commit, and after legacy-copy verification. It avoids starting subsequent
fallback writes or cloud queueing once loss is observed. An already-issued
IndexedDB write can still commit, so the resulting change may not have a
durable sync intent; affected editor, category, visibility, cleanup and CSV
flows report uncertainty and require review instead of claiming failure or
success. Play editor save/delete workflows are tracked
through their in-memory updates and the delete confirmation, and new-play media
attachments remain tracked until their asynchronous tasks settle. The editor
reports an uncertain outcome if lease loss is observed during a save; it cannot
undo a write already committed. Editor diagram/video selection, upload, and
removal workflows are also tracked, including prompts and confirmations. They
check the observed lease before later write steps and do not report success
after an observed loss. They cannot cancel an already-started write or request.
The diagram and video queue flushes also register as writers. An exclusive
operation is refused while a retry is in flight; a retry rejected while the local
gate is busy is requested again when admission or the operation finishes.
The flushes check the observed lease before sending and after asynchronous
steps, including before marking durable jobs complete. In isolated Chromium
tests, a loss observed before sending prevents the request, while a loss during
the response retains the queued Blob and reports failure; the server may
nevertheless have committed the request. The simulated WebKit runner could not
persist these test Blobs in IndexedDB, so these cases still need physical-device
validation. An already-started IndexedDB transaction or legacy Cache Storage
deletion can finish after lock loss, and the checks do not make those operations
atomic.
The outbox's manual retry reset and expired-completion cleanup are also tracked.
They check the observed lease after reads and immediately before each database
mutation; startup cleanup deferred by a busy gate resumes after admission.
Retry reset rechecks the current state in the transaction so a job newly
blocked for review is not unblocked by an older queued snapshot. Loopback
Chromium tests cover these races with the actual outbox, including a database
transaction blocked across observed lock loss. Enqueue, retry marking,
completion, and removal are now independently registered and check the lease
before each database mutation as well. A transaction already started can still
commit before loss is observed, including one that clears a completed Blob.
Best-effort health-receipt requests are also registered until fetch settles.
A request that never settles can therefore keep protected operations blocked;
aborting it would not prove the server did not commit. A busy-gate report is
deferred in memory and rereads the job and originating team and actor context
before sending; deleted jobs are skipped and a changed context waits for a
matching auth event. Deferral is lost on reload, and network or HTTP failures
are logged rather than retried. Requests already sent can still commit after
lease loss or a session change. Concurrent receipts are not ordered, and the
server's completed-state check is not atomic; these health reports are not
proof of media ownership or currentness and never replace the local outbox.
Direct diagram and video upload/removal, bulk diagram upload, and the signal
upload/delete follow-up register from before their write steps through their
local completion. The background legacy play-video and signal-video migrations
are registered too; a migration deferred by a busy local gate is requested
again after it opens. The guarded steps check before requests and after replies,
but cannot cancel a request already sent. Isolated Chromium and simulated
WebKit tests cover the gate and observed loss for these paths; the bulk-diagram
Blob case is Chromium-only because the simulated WebKit runner cannot persist
the fixture Blob. Other media operations, signal details, other reconciliation,
preview/cache writes, and writers outside these paths still need an audit.
Signal-record reconciliation now registers from before the media-journal
preflight until its local write and publish-status handoff settle. It checks
the current account and review hold after the index read, checks for observed
lock loss before saving, and retries a busy-gate attempt after the gate opens.
Deferred work is discarded with a warning if the account context changes.
Failed local saves no longer populate the signal cache or initiate the handoff.
If the account or hold changes during the publish handoff, the earlier local
save may already have succeeded; the error is reported rather than rolled back.
The handoff may queue later cloud work outside this writer registration. The
historical repair now runs only when this device records the matching team's
legacy (null) season, rechecks that marker before saving, and uses a fresh,
validated clip-index response rather than the shared in-memory index. The
server verifies and acknowledges the expected staff account and team before
listing clips. For this repair only, it also checks D1 before and after the
listing: the team must have no season records and its legacy clip control must
be open. Missing state or database errors fail closed, and the client requires
an explicit legacy-state acknowledgment; older servers fail closed. These two
reads add D1 round trips but are not an atomic fence over KV or the later local
save: cutover may begin after the last read. The repair reloads signal records
before merging, refusing unreadable or malformed
records rather than overwriting them from a stale cache. A new
or unverified local season pauses the repair with a warning; it is not
automatically retried when hydration later establishes the marker. Existing
signal records and ordinary staff viewing are unchanged. The local marker can
itself be stale, the index is not bound to a unique login session or a
particular media season, and component-name matching does not prove ownership. Season-aware
signal provenance, review, playback and server fences remain required before
activation; this guard is not a media fence.
New-play media preparation temporarily prevents saving, closing, and replacing
the editor; a file picker returning after its editor was replaced is rejected
with a warning to retain the original. Prepared selections remain in memory
until the play is saved and do not survive a browser or device interruption.
If a registered write also fails after an observed lease loss, the coordinator
logs the original failure and reports the uncertain lock-loss outcome.
Other writers, timers, requests, IndexedDB, and direct storage writes must be
audited before this is a real pause boundary.
Protected operations that need to write will also require an explicit safe
write path; the current registration rejects their ordinary tracked saves.
It cannot stop old clients.
Protected operations must await all their writes before releasing the lock.
The inactive single-tab callback receives a synchronous assertion scoped to
that exclusive operation. It rejects use after the callback ends and reports an
observed lock loss before subsequent guarded steps. Isolated tests exercise
video review with the real local tab lock and authenticated server adapters,
including lock revocation during review, a waiting tab, and lost-response
recovery. This is only a local coordination component, not the required
lossless writer barrier: admission is not wired into production startup, many
writers are not registered, lock revocation can be observed late, and other
devices and old clients are not fenced.
An isolated test showed that calling `document.open()` from a parser-executed
script does not stop the original page scripts from running before admission;
do not use that shortcut as a startup gate.
A separate, session-only gate prototype loaded the actual app shell after
admission in loopback Chromium and simulated WebKit tests: authentication,
integrity checks, and Script/Call Sheet navigation worked, and a waiting tab
requested no app scripts. In a separate network-outage test with a modified
prototype service worker, both browsers loaded a cached gate, held a second
tab until admission, and then loaded the cached app. The prototype served
the shell as nosniff `text/plain`; direct navigation remained inert, including
from cache. Both `/` and `/index.html` must be gated in any implementation.
An isolated browser test with service workers blocked now uses the extracted
coordinator with the real shell: a waiting tab requests only the coordinator
script, then initializes after the protected operation finishes. The test
prototype checks the lease again after fetching the shell and stops with a
visible error when the lock was lost, locks are unavailable, or the shell
cannot be fetched. This does not prove that the lease cannot be lost immediately
after the check or stop an already running app. It is still a prototype, not
an active startup or offline gate.
The isolated real-shell prototype also tests ordinary navigation away and
back while another tab attempts a protected operation: a retained lifetime
lock must prevent the operation, or the returning tab must wait at admission.
With BFCache enabled in full Chromium, an actual persisted restore retained
the lifetime lock and blocked a competing protected operation. However, when
that lock was stolen while the page was cached, `pageshow` ran and the old
`startWorkspaceTabLease()` returned before the loss event arrived. The
coordinator now revalidates on persisted `pageshow` and on return to a visible
page after being hidden: it pauses new writes, latches a conflict if tracked
work was active, waits for tracked writers to drain, then holds admission,
releases and awaits the previous lifetime request, and reacquires a shared
lease. Browser tests exercise both successful BFCache restore and deferred
revocation using this built-in hook. It is not connected to app startup and
cannot stop untracked writes, old clients, other devices, or work already past
its final check. This does not prove behavior on a physical iPad.
Explicit Script and Wristband saves, Save As/copy, and library overwrites now
retain the editor as dirty and report an unconfirmed local write rather than
finalizing it. A retry is possible with the current work still open; because
storage can fail after writing locally, coaches should check the library before
retrying. Other library mutations and independent writers are not covered by
this safeguard, so it is not a writer-pause boundary.
Script saves finalize their local snapshot before awaiting a player update.
An editor revision prevents a later publish response from marking newer work
clean or letting Save & New discard it; title and date edits also mark the
editor dirty and schedule the named save. Overwrite confirmation rechecks the
editor, re-reads the library, and rejects a changed target before writing.
These checks do not provide an atomic cross-tab comparison or coordinate
background writers.
When an immediate player handoff joins an in-flight team publish, it checks
the durable journal after that publish and waits for a follow-up when needed.
Player jobs are not completed by an older snapshot while a newer local
generation remains queued. Failed follow-ups keep the journal for retry.
Controlled tests cover these races; loopback Chromium and simulated iPad
WebKit also exercise the real IndexedDB journal with a stubbed publish.
This receipt ordering is not a pause or drain for all workspace writers.
An automated loopback test also uses the actual app shell and a modified
test-only service worker: during a server connection outage, both cached entry
paths wait at admission and load the shell only after the operation finishes.
Direct shell navigation remains inert online and from cache. This test uses
local authentication and does not establish production cutover or device
lifecycle behavior.
Playwright's simulated offline mode failed to navigate in WebKit even with
the existing app; a server-side connection failure was used instead, so real
iPad offline behavior remains unverified. `document.open()` removes window
lifecycle listeners registered before it; a synthetic pagehide reached a
listener registered afterward. This is not an implemented gate or a
production service-worker, real lifecycle, lock-loss, or production-auth
validation.
These checks do not make separate stores atomic or prevent later writes.
Ordinary saves also retain a different legacy copy rather than silently
discarding it; IndexedDB remains the authoritative playbook.
This does not protect all ordinary playbook writes, make browser stores atomic
together, or replace a season transition fence.
Imported plays must clear old player names and lineup assignments while
retaining their position slots. The import planner normalizes personnel
variants to supported fields so nested legacy roster links are not carried
forward; free-text notes and player rules may still contain names and require
coach review.
The append-only playbook import planner creates fresh play/media IDs, records
the source season and play for repeat-import detection, and removes known
legacy media references. Imported plays are marked to avoid content-derived
media lookup or automatic legacy clip migration. This client-side isolation
is not server-enforced media-origin authorization; the planner is not yet
connected to a mutating import UI or a season reset. Settings offers a
read-only selection preview using the planner; it writes nothing, and its
counts can change before a real import. It does not authorize or copy media.
Legacy diagram lookup does not infer a source from an isolated play with
matching call text. Reload does not synthesize a missing isolated media ID;
such a record requires review rather than an inferred media link.
Play membership checks also avoid matching isolated plays by call text.
Playbook normalization stops before changing records if an isolated ID or
media reference conflicts with another play; it does not guess an owner.
Call Sheet, Game Plan, Script transfers, editor/quiz repair, and CSV reference
refresh preserve that boundary. Player release construction rejects a
cross-boundary source or media collision rather than publishing a guessed link.

## Boot And Startup

Startup is intentionally bounded. `js/app-init.js` restores local data first,
waits for auth readiness, waits briefly for player bootstrap if the user is a
player, then releases the loading screen. Heavy or non-critical work should be
queued through `window.appStartup.queueTask()` after first paint.

Current first-load sequence:

1. Run storage migrations.
2. Hydrate the playbook from `storageManager.getPlaybook()`; IndexedDB is the
   authority, not localStorage.
3. Restore active app surfaces with `restoreStoredPlaybookSession()`.
4. Initialize modules and active tab surfaces.
5. Wait for `whenAuthReady()` with a bounded timeout.
6. For player logins, wait briefly for `waitForPlayerStartupBootstrap()`.
7. Release the startup loader.
8. Run post-startup tasks such as the clip index warmup.

Rule: do not put image bodies, video manifests, large quiz media, or full media
publish checks in the blocking startup path. Gate only the data needed to show a
stable first screen.

## Authentication Contract

Cloudflare middleware protects the deployed app before the SPA loads. The
server owns authentication; `js/auth.js` only mirrors the confirmed session
into role-aware UI after `/auth/me` resolves. The first screen stays locked
until that bounded check completes, so no role-restricted controls flash before
the user is known.

- Sessions use the browser-enforced `__Host-bc_auth` cookie: secure, HTTP-only,
  same-site, path-rooted, and host-only.
- Player accounts live in D1 and use PBKDF2 password hashes, per-account
  lockout, and server-side session invalidation on password change/reset.
- Invitation and password-reset tokens are hashed at rest and atomically
  consumed once.
- Static staff credentials support PBKDF2 values in their existing Cloudflare
  secret names during the pre-season secret rotation; legacy SHA-256 values are
  a short-term compatibility path, not the desired steady state.
- If `/auth/me` cannot resolve in 3.5 seconds, the app presents sign-in rather
  than releasing an unverified session. Local cached sessions are only reused
  offline or on localhost.

The remaining external decision is availability policy during a D1 outage:
staff can still authenticate with their static credentials, while D1 player
login and D1-backed rate-limit checks depend on the database.

## Event And UI Wiring

Interactive markup uses delegated `data-action`, `data-oninput`, and
`data-onchange` handlers. Central dispatch lives in `js/app-events.js`, with
some container-scoped handlers inside feature modules.

Rules:

- Prefer top-level function declarations for delegated actions.
- Add `window.X = ...` only when code must cross lexical scope, support browser
  diagnostics, or be runtime-patched.
- If a new direct `window.X =` export is intentional, update `AGENTS.md`'s
  export manifest.
- Keep routine save, cloud, media, and player publish state in the workspace
  sync dock, not in ad hoc toasts.

## Quality Gate And Safe Refactoring

`npm run test:quality` is the local V1 quality gate: static/contract checks,
function-logic tests, and first-load hydration. GitHub Actions runs the same
gate on pushes and pull requests. The Playwright phone/iPad suites remain the
required focused checks after player-shell or responsive changes.

The release gate (`scripts/release-quality-gate.sh`) runs independent checks
concurrently through `scripts/run-parallel.mjs`: the listed node contract tests
(`scripts/unit-tests.json`, `scripts/release-contract-tests.json`) share no
state, and the tablet, WebKit iPad, hydration, and season-release browser
phases each own a loopback port and a `BCOFFENSE_E2E_ARTIFACT_DIR`. Add a new
node contract test to `scripts/unit-tests.json`. The runner fails if any job
fails, is skipped, or if the number run differs from the number listed.
`BCOFFENSE_WEBKIT_CONCURRENCY` bounds parallel WebKit batches (default 1).

The app is intentionally global-scope, so global cleanup means making the
contract explicit—not converting it wholesale into modules. Run
`npm run audit:globals` to verify every direct `window.X =` export is declared
in `AGENTS.md` and to identify same-file optional guards worth reviewing in the
next small ownership slice.

## Data Authority

Use `STORAGE_KEYS` and `storageManager` for persistent records. Literal
localStorage keys should be treated as a bug unless they are a documented
compatibility fallback.

Important authorities:

- Playbook data: IndexedDB through `storageManager.getPlaybook()` /
  `storageManager.setPlaybook()`.
- Module settings and drafts: compressed localStorage through `storageManager`.
- Play diagrams: `bcoffense-images` IndexedDB via `window.playImages`.
- Video clips: Cloudflare R2 plus KV manifests via `window.playClips`.
- Signals: local `STORAGE_KEYS.SIGNALS` records, with clip bytes stored through
  the same remote clip API.
- Player quiz history/rewards/stickers: local storage with leaderboard sync via
  `js/player-quiz-sync.js`.

## Save, Publish, And Player Readiness

The current product contract is one write tree:

1. Save local edits.
2. Publish the team workspace backup.
3. Publish changed player-visible media.
4. Record publish activity and readiness.
5. Let players update quietly on login/resume.

Daily coach-facing language should stay at:

- Save
- Publish
- Update

Lower-level terms such as Cloud Sync, push, pull, diagram sync, and raw backup
restore belong in admin recovery surfaces.

Main owners:

- `js/workspace-sync.js`: shared visible queue, connection state, and the one
  background-request outage circuit. Quiet polls must use
  `canAttemptBackgroundRequest()` and report their result here instead of
  creating another per-feature retry timer.
- `js/cloud-sync.js`: publish/update orchestration and activity log.
- `js/script-player.js`: player-visible script publishing and publish status.
- `js/play-images.js`: diagram readiness reports and media publish.
- `js/play-clips.js`: clip upload and clip manifest/index state.
- `js/media-inventory.js`: coach-facing media inventory and cleanup candidate
  report.
- `js/signals.js`: signal clip upload and signal publish metadata.

## Surgical Cleanup Protocol

Do not rewrite the global-scope app in one pass. The safe target is a smaller
number of explicit owners, reached through reversible slices:

1. **Map before moving.** Record the current owner, callers, persisted keys,
   public actions, and success/failure behavior. Run `npm run audit:globals`
   before and after each slice.
2. **Make one authority executable.** Move shared policy behind a narrow
   existing boundary (for example, `workspace-sync` for background retries)
   while feature modules retain their own data and presentation.
3. **Dual-read before deletion.** Any storage, media, or identifier migration
   must read the new canonical form first and retain the old form as a
   documented recovery fallback until production inventory proves it is empty.
4. **Add a removal gate.** A legacy path can be deleted only after a migration
   is idempotent, an inventory shows no remaining records, a backup/rollback
   test exists, and the targeted contract test passes.
5. **Ship one boundary at a time.** Require unit contracts, smoke checks,
   hydration E2E, and a production deployment verification before starting the
   next owner slice. Do not combine visual restyling, data migration, and
   startup-load changes in one release.

Current cleanup order:

1. Shared sync/retry/status ownership (in progress).
2. Save-current behavior for Script, Call Sheet, Game Plan, and Wristband,
   using one explicit current-record identity per surface.
3. Cross-file global guard reduction by owner, starting with shell and command
   dispatch boundaries.
4. Data/media legacy retirement only after the existing admin inventory and
   migration reports show a zero remaining count.
5. First-load performance changes only after measurements identify a safe,
   independent feature boundary; loading-order correctness outweighs a
   speculative lazy-load win.

## Media Architecture

### Diagrams

Local diagram path:

1. Image file is compressed in `playImages.compress()`.
2. Blob is stored in IndexedDB under compatible play signatures.
3. Render paths use object URLs from `playImages.urlForPlay()` /
   `playImages.urlForDisplayPlay()` when already cached.
4. Async paths call `ensureUrlForPlay()` or `ensureDisplayUrlForPlay()`.
5. Smart crop/canvas hydration is provided by
   `playImages.hydrateSmartDiagramImages()`. `getSmartDiagramContentBounds()`
   segments ink into horizontal bands and trims name/title text at the extreme
   top and bottom (short, low-ink, gap-separated bands only), then re-centers
   the play from the retained rows with padding. It never trims interior
   content, so deep safeties and wide splits are preserved.

Remote player path:

1. Published diagrams are uploaded to R2 through `PUT /images/file?sig=...`.
2. Players check `GET /images/manifest?sig=...` before fetching the body.
3. Players fetch `GET /images/file?sig=...`; successful blobs are cached back
   into IndexedDB for later local use.
4. Missing states should distinguish checking, unpublished, offline, and load
   error.

Performance note: quiz diagram rendering is currently synchronous. If the
object URL is not already in the local URL cache, a diagram question may fall
back to non-diagram behavior until another path hydrates it.

### Clips

Clips are remote-first. `js/play-clips.js` stores clip metadata in KV manifests
and streams bytes from R2 through `/clips/file`. The service worker intentionally
bypasses `/clips/` so browser video range requests can work without Cache API
206-response problems.

Current fast paths:

- `/clips/sigs` warms a session-level signature index after startup.
- `playClips.hasForPlay()` lets cards show clip availability without per-row
  manifest requests after the index is loaded.
- `playClips.listForSig()` uses a short-lived manifest cache.
- `playClips.listForSigs()` uses `/clips/batch-manifest` when available, then
  falls back to bounded one-at-a-time manifest reads.
- Loop previews use muted autoplay and `preload="auto"`.
- Signal quiz media preloads a small upcoming window through hidden video
  elements.
- New clip uploads are downscaled to a 720p long edge with a bitrate cap in
  `createSilentVideoFile()`, so player phones decode small clips instead of full
  1080p source. Optimization of existing play and signal clips is paused:
  the legacy KV manifest cannot conditionally replace a clip without risking
  lost references on failure or concurrent writes. Both optimizer API entry
  points reject before making requests; Media Inventory and Signals explain
  the pause. Re-enable only after a season-aware, concurrency-safe replacement
  and recovery path exists. Older deployed clients are not protected by this
  client-side pause.

Current cost centers:

- Signal selector playback fetches each selected chip manifest on demand.
- Player readiness still needs deeper domain-level versioning so "ready" can be
  tied to one published workspace version instead of several module timestamps.

### Inventory

`js/media-inventory.js` provides the coach-facing `Media Inventory` report from
the Playbook analytics and data tools. It intentionally reads existing media
authorities instead of creating a new source of truth:

- Local diagram keys and blob sizes from `playImages.loadKeys()` /
  `playImages.get()`.
- Player-visible script readiness from
  `playImages.buildPlayerMediaPublishReport()`.
- Remote play and signal clip manifests from `playClips.listForSigs()`.
- Signal records from `STORAGE_KEYS.SIGNALS`.

Use this report before deleting local media or tuning quiz load performance. It
surfaces largest blobs, unreferenced local diagram keys, player-visible diagram
or clip gaps, signal clip gaps, and quiz source readiness in one place.

### Signals

Signals are component-level clips, not play-level clips. A signal record stores
component metadata and a `clipKey` such as `signals/motion/jet`. A play resolves
signals by canonical compare keys across formation, tags, blocking, and motion
fields.

This design avoids duplicating the same motion/tag clip across plays. Preserve
that model: do not attach signal clips directly to every play unless a future
migration explicitly changes the media domain.

## Quiz Architecture

The quiz engine lives in `js/script-quiz.js`, with diagram warmup and
signal-video preparation isolated in `js/script-quiz-media.js`. Its progress
data layer loads immediately afterward in `js/script-quiz-progress.js`.
Together they own:

- Quiz hub and mode cards.
- Coach quiz setup, source readiness, and source preview.
- Quiz settings and source availability; progress owns attempts, rewards,
  leaderboard summaries, and weak areas.
- Question generation and answer feedback.
- Signal Sprint, 6 Seconds of Battle, Heat Check, and Full Play Call.
- Diagram prompt rendering and signal video prompt rendering.

Core flow:

1. Player chooses a source or starts from a published script.
2. Source items become `_quizPlays`.
3. `_buildQuizQuestion()` chooses the fairest available question type.
4. `_getQuizQuestionAndChoices()` builds choices and caches by question key.
5. `renderScriptQuizPlay()` renders prompt, choices, diagrams, signal videos,
   feedback, and preload work.
6. Attempts save locally and queue leaderboard sync.

Quiz media behavior:

- Diagram questions call `_quizDiagramUrl()` and render a smart-diagram image.
- Signal questions carry a ready clip URL on the item/record.
- Signal quizzes call `_preloadUpcomingQuizSignalMedia()` on each render.
- A correct answer auto-advances after a short celebration in every non-timed
  quiz (`_maybeAutoAdvanceQuizAfterAnswer`); a wrong answer stays so the player
  can study the miss. Speed signal games keep their own timed advance.

Quiz question quality:

- Distractors are believable look-alikes, not random plays. Signal questions
  keep wrong answers in the same signal component type (a formation question
  offers other formations, pulled from the full signal library including values
  with no clip yet). Recognition/rule questions rank distractors by
  `_quizPlayDistractorScore` (shared formation/personnel/type/base play), then
  shuffle within a small plausibility window so repeats still vary.
- `_quizQuestionQuality()` still downgrades a question to a study card when it
  cannot find enough clean distractors.

## Cleanup And Performance Findings

Baseline audit:

- `node scripts/cleanup-audit.mjs` currently passes:
  no missing `data-action` handlers, no missing declarative input handlers, no
  unloaded JS, no unlinked CSS, no missing index assets, and no service-worker
  cache omissions.

Highest-impact cleanup work:

1. Continue shrinking `js/script-quiz.js` behind the same public delegated
   functions. Pure quiz scoring, question generation, source selection, signal
   games, and render helpers can move into smaller follow-up files once the
   first split stays stable.

2. Extend the quiz media preparation step.
   Before a quiz starts, build a small media plan for the selected source:
   local diagram keys, remote diagram manifest keys, signal clip keys, and the
   first N clip URLs. The first bounded warmup exists; keep expanding it only
   where it measurably reduces player-visible wait.

3. Add a diagram URL cache warmup by quiz source.
   For diagram-heavy modes, call `playImages.ensureDisplayUrlForPlay()` for the
   first few quiz items before showing question one. Keep this bounded and skip
   on data-saver connections.

4. Move media readiness to domain summaries.
   Player publish readiness should answer "script data, diagrams, clips,
   signals, quizzes" from one summary object instead of recomputing each surface
   independently. The first staff-facing summary now exists as Media Inventory;
   the next step is sharing that summary with publish and quiz launch flows.

5. Keep service-worker strategy explicit.
   Clips should continue to bypass the worker. Images can stay cacheable through
   HTTP cache and IndexedDB, but any SW changes must preserve private/auth-only
   media behavior.

First implementation slice, landed 2026-07-14:

1. Added `playClips.getManifestCache()` / cached `listForSig()` with a short TTL.
2. Added `playClips.listForSigs(sigs)` as a client helper, even before adding a
   server batch endpoint.
3. Used that helper in `getSignalQuizItems()` and Full Play Call item building.
4. Added a bounded `prepareQuizMedia(items, mode)` helper for first-question
   diagrams and signal videos.

Second implementation slice, landed 2026-07-14:

1. Added `/clips/batch-manifest` and `/images/batch-manifest` server endpoints.
2. Used the batch endpoints from quiz launch and player media readiness checks.
3. Added opt-in quiz launch timing through the existing `bcoPerf` / `?perf`
   instrumentation path.
4. Recorded first-question timing with `quiz:first-question-visible`.
5. Recorded media warmup timing with `quiz:media-prep`,
   `quiz:diagram-readiness`, `quiz:video-preload`, and
   `quiz:clip-manifest`.
6. Recorded reusable batch endpoint timing with `media:image-batch-manifest`
   and `media:clip-batch-manifest`.
7. Kept timing out of user-facing UI; inspect with
   `window.perfMonitor.report()` and `window.appDiagnostics.report()` when
   `localStorage.bcoPerf = "1"` or `?perf` is enabled.

Third implementation slice, landed 2026-07-14:

1. Added `js/media-inventory.js` for a cross-media inventory/report modal.
2. Wired Media Inventory into Playbook analytics and data actions.
3. Counted local diagram storage, largest files, unreferenced diagram keys,
   player-visible script media gaps, signal clip gaps, and quiz source readiness.
4. Added smoke contracts for the new report and asset wiring.

Fourth implementation slice, landed 2026-07-14 (quiz quality + media speed):

1. Made signal-quiz distractors same-component-type and sourced them from the
   full signal library, including values without clips.
2. Ranked recognition/rule distractors by play similarity
   (`_quizPlayDistractorScore`) and shuffled within a plausibility window.
3. Added correct-answer auto-advance with a celebration to standard quizzes
   (`_maybeAutoAdvanceQuizAfterAnswer`), keeping wrong answers for study.
4. Extended `getSmartDiagramContentBounds()` to trim name/title text bands and
   re-center the play from retained rows.
5. Capped new clip uploads to a 720p long edge with a bitrate ceiling in
   `createSilentVideoFile()`.
6. Added an admin **Optimize Clips** pass (Media Inventory + Signals). It is
   now paused because delete-then-upload and rollback cannot safely replace a
   clip, and signal manifest replacement is not concurrency-safe either.

Next implementation slice:

1. Add a focused Playwright check that Signal Sprint question one and question
   two render without a visible loading pause on mobile.
2. Split quiz internals out of `js/script-render.js` once the media path stays
   stable.

## Verification Gates

Use these before and after architecture or media changes:

```sh
node scripts/cleanup-audit.mjs
node scripts/smoke-check.js
npm run test:e2e:local:hydration
npm run test:e2e:local:phone
```

For narrow media/quiz work, also run:

```sh
npm --prefix tests exec -- playwright test specs/07-player-mobile.spec.js
```

If repo-wide smoke or Playwright is already red for unrelated reasons, record
the exact failing check and keep the status scoped.
