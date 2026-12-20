import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (relativePath) => readFile(new URL(relativePath, `file://${root}/`), "utf8");

const [editor, images, gamePlan, callSheet, scriptAdd, scriptShared, gamePlanIntegrations, clips, quizFoundation, quiz] = await Promise.all([
  source("js/playbook-editor.js"),
  source("js/play-images.js"),
  source("js/gameplan.js"),
  source("js/callsheet.js"),
  source("js/script-add.js"),
  source("js/script-shared.js"),
  source("js/gameplan-integrations.js"),
  source("js/play-clips.js"),
  source("js/script-quiz-foundation.js"),
  source("js/script-quiz.js"),
]);

assert.match(
  editor,
  /function _resolvePlayEditorMasterIndex\(play\)[\s\S]*?const source = resolveWorkflowPlay\(play\);[\s\S]*?return source \? plays.indexOf\(source\) : -1;/,
  "a script row resolves its canonical source by stable ID before legacy content matching",
);
assert.match(
  editor,
  /function openPlayEditorForPlay\(play, options = \{\}\)[\s\S]*?const masterIndex = _resolvePlayEditorMasterIndex\(play\);[\s\S]*?if \(masterIndex < 0\) \{[\s\S]*?return;[\s\S]*?_editingMasterIdx = masterIndex;[\s\S]*?const canonicalPlay = _editingMasterIdx >= 0 \? plays\[_editingMasterIdx\] : null;[\s\S]*?_populateEditorForm\(canonicalPlay, false, options\);/,
  "the editor rejects missing sources and forwards layer options when populating the canonical play",
);
assert.match(
  editor,
  /pushRemote\(play, blob, \{\s*fresh: true,\s*originEvidence: context\.origin,\s*workspaceRevisionEvidence: context\.workspaceRevisionEvidence,\s*\}\)/,
  "an explicit editor diagram replacement requests a fresh remote media version",
);
assert.match(
  images,
  /async function checkRemoteForPlay\(play, options = \{\}\)[\s\S]*?if \(options\.fresh === true\) _remoteManifestCache\.delete\(identityKey\);/,
  "fresh media checks bypass a stale manifest cache without changing normal page caching",
);
assert.match(
  images,
  /function displaySignaturesForPlay\(play\)[\s\S]*?const mediaId = typeof getPlayMediaId[\s\S]*?const exactCandidates = \[[\s\S]*?mediaId,/,
  "display lookups include the canonical cloud media ID after a successful R2 download",
);
assert.match(
  images,
  /function signaturesForPlay\(play\)[\s\S]*?const mediaId = typeof getPlayMediaId[\s\S]*?const candidates = \[[\s\S]*?mediaId,/,
  "shared image operations retain the canonical cloud media ID alongside legacy identifiers",
);
assert.match(
  scriptAdd,
  /function createScriptPlayFromPlaybook\(play, options = \{\}\)[\s\S]*?mediaId: typeof getPlayMediaId[\s\S]*?copy\.scriptPersonnelVariantId = personnelVariantId/,
  "script-copy fallback preserves the canonical media ID and an explicit approved personnel selection",
);
assert.match(
  scriptShared,
  /refreshLinkedScriptPlaysFromPlaybook\(sourcePlay\)[\s\S]*?mediaId: typeof getPlayMediaId/,
  "script refresh fallback preserves the canonical media ID",
);
assert.match(
  callSheet,
  /function copyPlayForCallSheet\(play, overrides = \{\}\)[\s\S]*?mediaId: typeof getPlayMediaId/,
  "call-sheet fallback preserves the canonical media ID",
);
assert.match(
  gamePlanIntegrations,
  /pushGamePlanToScript\(\) \{\s*return reviewGamePlanPeriod\(\)[\s\S]*?createScriptFromGamePlan\(\)[\s\S]*?createScriptPlayFromGamePlan\(play,/,
  "both Game Plan transfers delegate to the Script copy path",
);
assert.match(
  scriptAdd,
  /function createScriptPlayFromGamePlan[\s\S]*?createScriptPlayFromPlaybook\(play,[\s\S]*?function reviewGamePlanPeriod[\s\S]*?createScriptPlayFromGamePlan\(play,/,
  "selected calls use the shared canonical media copy path",
);
assert.match(
  clips,
  /function candidateSigs\(play\)[\s\S]*?getPlayMediaId\(play\)[\s\S]*?return out;[\s\S]*?function sigForPlay\(play\)[\s\S]*?function hasForPlay\(play\)[\s\S]*?const sig = sigForPlay\(play\)/,
  "play-video runtime reads use the permanent media ID rather than historic display signatures",
);
assert.match(
  images,
  /async function _pushRemote\(play, blob, options, assertReady\)[\s\S]*?await checkRemoteForPlay\(play, \{ fresh: true \}\);/,
  "explicit diagram uploads compare against the current cloud version before writing",
);
assert.match(
  gamePlan,
  /function refreshGamePlanFromPlaybook\(\)[\s\S]*?const fresh = resolveWorkflowPlay\(snap\);[\s\S]*?copyPlayWithSourceIdentity\(fresh, preserved\)/,
  "Game Plan refreshes linked cards from their canonical source before legacy call matching",
);
assert.match(
  callSheet,
  /function refreshCallSheetFromPlaybook\(\)[\s\S]*?const fresh = resolveWorkflowPlay\(snap\);[\s\S]*?copyPlayForCallSheet\(fresh, getCallSheetLocalOverrides\(snap\)\)/,
  "Call Sheet refreshes linked cards from their canonical source while preserving cell-local display overrides",
);
assert.match(
  quizFoundation,
  /function renderQuizPage\(\)[\s\S]*?playerQuizHubOverlay[\s\S]*?_renderPlayerQuizHub\(\)/,
  "the Quiz page owns one shared player study configuration flow",
);
assert.match(
  quiz,
  /function _syncPlayerQuizPositionDefault\(\)[\s\S]*?_resolveQuizPositionKeysForMode\(_quizPositionMode\)/,
  "the Quiz page preserves the roster-derived quiz position default",
);
assert.match(
  quizFoundation,
  /function _getQuizRosterPlayerForCurrentUser\(/,
  "the Quiz page keeps roster identity as the source of its position default",
);
assert.match(
  quiz,
  /function openPlayerQuizHubWithMode\(modeKey = ""\)[\s\S]*?openPlayerQuizHub\(\);/,
  "Quiz shortcuts open the single shared quiz configuration flow",
);

console.log("script editor canonical media and leaderboard quiz launcher contracts passed");
