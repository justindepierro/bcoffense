import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const [session, callSheet, render] = await Promise.all([
  readFile(new URL("js/app-session.js", `file://${root}/`), "utf8"),
  readFile(new URL("js/callsheet.js", `file://${root}/`), "utf8"),
  readFile(new URL("js/callsheet-render.js", `file://${root}/`), "utf8"),
]);

assert.match(
  session,
  /const LEGACY_DRAFT_AUTO_RESTORE_ENABLED = false;/,
  "legacy draft recovery cannot auto-prompt on normal tab startup",
);
assert.match(
  session,
  /function runDraftRestoreCheckForTab\(tabName\) \{\s*if \(!LEGACY_DRAFT_AUTO_RESTORE_ENABLED\) \{\s*draftRestoreChecksRun\.add\(tabName\);\s*return;/,
  "startup exits before calling a legacy draft restore handler",
);
assert.match(
  callSheet,
  /function retireCallSheetRecoveryDraft\(\)[\s\S]*?discardDraftData\(\s*STORAGE_KEYS\.CALLSHEET_DRAFT/,
  "Call Sheet owns a single helper for retiring stale whole-page recovery data",
);
assert.match(
  callSheet,
  /function saveCallSheet\(\{ localOnly = false \} = \{\}\)[\s\S]*?if \(!_csWriteWorkingRecord\(STORAGE_KEYS\.CALL_SHEET, callSheet, \{ localOnly \}\)\) return false;\s*if \(!localOnly\) _csCompleteAuthoredSave\(\);/,
  "only a successful authored Call Sheet save retires an older recovery draft",
);
assert.match(
  callSheet,
  /function _csCompleteAuthoredSave\(\) \{\s*if \(!hasUnsavedCallSheetWrites\(\) && !_csHoldDraftRetirement\) retireCallSheetRecoveryDraft\(\);/,
  "authored saves honor pending writes and draft retirement holds",
);
assert.doesNotMatch(
  callSheet,
  /function scheduleCallSheetAutosave\(/,
  "Call Sheet no longer continuously creates a second full-page draft record",
);
assert.match(
  render,
  /function saveCallSheetSettings\(\{ localOnly = false \} = \{\}\)[\s\S]*?if \(!_csWriteWorkingRecord\(STORAGE_KEYS\.CALL_SHEET_SETTINGS, callSheetSettings, \{ localOnly \}\)\) return false;[\s\S]*?if \(!localOnly && !hasUnsavedCallSheetWrites\(\) && !_csHoldDraftRetirement[^\n]*\) \{\s*retireCallSheetRecoveryDraft\(\);/,
  "a settings edit retires the older Index Card draft while a passive repair leaves it intact",
);

console.log("draft recovery safety contract: passed");
