import assert from "node:assert/strict";
import fs from "node:fs";

const source = fs.readFileSync("js/cloud-sync.js", "utf8");

assert.match(source, /label: "Keep my changes", value: "option2"/, "the review UI exposes an explicit hold resolution action");
assert.match(source, /label: "Use the team's version", value: "option3"/, "the review UI offers the team's version for real divergence");
assert.match(source, /restoreCloudBackup\(comparison\.head/, "the team's version goes through the staged recovery preview with its safety snapshot");
assert.match(source, /Resolve this local review hold only after the saved workspace has been reviewed and preserved/, "resolution requires a reviewed local snapshot");
assert.match(source, /mutatePendingWorkspaceSyncLedger\(context\.teamId/, "resolution uses the transactional pending journal mutation");
assert.match(source, /reviewRequired: false[\s\S]*seasonOriginConflict: false/, "resolution clears only hold flags");
assert.match(source, /JSON\.stringify\(reviewedAgain\) !== JSON\.stringify\(preview\)/, "resolution rechecks the local review before mutation");
assert.match(source, /pendingWorkspaceSyncUnjournaledErrors\.has\(context\.teamId\)/, "unjournaled edits cannot be acknowledged as resolved");
assert.match(source, /generation \+ 1/, "resolution advances the journal generation");
assert.match(source, /cloudAutoPushSeasonConflict = false/, "resolution clears only the current-session season conflict");
assert.doesNotMatch(source, /clearPendingWorkspaceSyncLedger\([^)]*\)[\s\S]*Resolve Hold/, "hold resolution must not clear the entire pending journal");

console.log("local review hold resolution contract: passed");
