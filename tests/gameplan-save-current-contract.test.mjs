import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const root = fileURLToPath(new URL("..", import.meta.url));
const [snapshots, pageActions, gamePlan] = await Promise.all([
  readFile(new URL("js/gameplan-snapshots.js", `file://${root}/`), "utf8"),
  readFile(new URL("js/page-actions.js", `file://${root}/`), "utf8"),
  readFile(new URL("js/gameplan.js", `file://${root}/`), "utf8"),
]);

assert.match(snapshots, /function _gpResolveCurrentSnapshotForSave\(board, all, key\)/, "normal Save resolves a current sheet");
assert.match(snapshots, /_gpFindSnapshotByName\(snapshots, sheetName\)/, "a matching named sheet is reused instead of copied");
assert.match(snapshots, /function _gpHasAmbiguousSnapshotName/, "a duplicate plan label is distinguished from a unique legacy recovery match");
assert.match(snapshots, /More than one saved plan has this name/, "ambiguous legacy plan identity cannot overwrite an arbitrary record");
assert.match(snapshots, /return key === "__unassigned__" \? "Current Game Plan" : `vs \$\{key\} Game Plan`/, "an unnamed board gets one stable default sheet name");
assert.match(snapshots, /options\.asNew\n    \? null\n    : _gpResolveCurrentSnapshotForSave/, "ordinary Save resolves the current sheet while Save As does not");
assert.match(snapshots, /title: "Save Game Plan as New"/, "the naming prompt belongs only to Save As");
assert.match(snapshots, /board\.sheetTitle = String\(snapshot\?\.name \|\| board\.sheetTitle \|\| ""\)/, "visible sheet title stays aligned with the saved sheet");
assert.match(pageActions, /label: "Save As"/, "Game Plan uses the app-wide Save / Save As vocabulary");
assert.match(pageActions, /<strong>Save<\/strong> updates this current sheet/, "Plan Center explains the no-copy save behavior");

function createGamePlanHarness() {
  const keys = { GAME_PLAN_BOARDS: "boards", GAME_PLAN_SNAPSHOTS: "plans", GAME_PLAN_TEMPLATES: "templates" };
  const data = new Map();
  const state = { opponent: "Rivals", failure: null, writes: [], toasts: [], completed: 0, prompt: "Friday copy" };
  const sandbox = vm.createContext({
    STORAGE_KEYS: keys,
    storageManager: {
      get: (key, fallback) => structuredClone(data.get(key) ?? fallback),
      set: (key, value) => {
        state.writes.push(key);
        if (state.failure === key) return false;
        data.set(key, structuredClone(value));
        return true;
      },
    },
    window: {},
    document: { addEventListener() {} },
    safeDeepClone: structuredClone,
    escapeHtml: (value) => value,
    getStablePlaySourceId: (play) => play?.id || "",
    getPlayIdentityKey: (play) => play.id,
    getGameWeek: () => ({ opponentName: state.opponent }),
    showPrompt: async () => state.prompt,
    showConfirm: async () => true,
    showToast: (message, options) => state.toasts.push({ message, type: options?.type }),
    completeArtifactSaveLifecycle: () => state.completed++,
    recordArtifactModified: () => state.completed++,
    renderGamePlan() {},
  });
  vm.runInContext(gamePlan + "\n" + snapshots + "\n" + pageActions, sandbox);
  vm.runInContext(`_paRenderGamePlanPlanCenter = () => {};
    _gpUpdateBoard((board) => { board.assignments.Run.push({ id: "new-play" }); });`, sandbox);
  state.writes.length = 0;
  return { sandbox, data, state };
}

{
  const { sandbox, data, state } = createGamePlanHarness();
  const originalBoard = structuredClone(data.get("boards"));
  state.failure = "plans";
  assert.equal(await sandbox.saveGamePlanSnapshot(), false);
  assert.deepEqual(state.writes, ["plans"], "a rejected snapshot write never moves the active pointer");
  assert.deepEqual(data.get("boards"), originalBoard, "the board and its edits are preserved");
  assert.equal(data.has("plans"), false);
  assert.equal(state.completed, 0);
  assert.equal(state.toasts.at(-1).type, "error");

  state.failure = "boards";
  assert.equal(await sandbox.saveGamePlanSnapshot(), false);
  const storedPlan = data.get("plans").Rivals[0];
  assert.equal(storedPlan.board.assignments.Run[0].id, "new-play");
  assert.deepEqual(data.get("boards"), originalBoard);
  assert.match(state.toasts.at(-1).message, /Saved Plans/);
  assert.equal(state.completed, 0);
  assert.equal(state.toasts.some((toast) => toast.type === "success"), false);

  state.failure = null;
  state.writes.length = 0;
  assert.equal(await sandbox.saveGamePlanSnapshot(), true);
  assert.deepEqual(state.writes, ["plans", "boards"]);
  assert.deepEqual(data.get("plans").Rivals.map((plan) => plan.id), [storedPlan.id]);
  assert.equal(data.get("boards").Rivals.activeSnapshotId, storedPlan.id);
  assert.equal(state.completed, 1);

  state.writes.length = 0;
  assert.equal(await sandbox.saveGamePlanSnapshot(), true);
  assert.deepEqual(state.writes, ["plans"], "saving the current plan skips a redundant pointer write");
}

{
  const { sandbox, data, state } = createGamePlanHarness();
  await sandbox.saveGamePlanSnapshot();
  const activeId = data.get("boards").Rivals.activeSnapshotId;
  state.failure = "boards";
  assert.equal(await sandbox.saveGamePlanSnapshotAsNew(), false);
  const copy = data.get("plans").Rivals.find((plan) => plan.name === "Friday copy");
  assert.ok(copy, "a failed Save As activation retains a loadable copy");
  assert.equal(data.get("boards").Rivals.activeSnapshotId, activeId);

  state.failure = "plans";
  state.prompt = "Renamed";
  assert.equal(await sandbox.renameGamePlanSnapshotFromActions(activeId), false);
  assert.equal(data.get("plans").Rivals.find((plan) => plan.id === activeId).name, "vs Rivals Game Plan");
  assert.equal(data.get("boards").Rivals.activeSnapshotName, "vs Rivals Game Plan");

  state.failure = null;
  assert.equal(await sandbox._gpLoadSnapshot(copy.id), true);
  assert.equal(data.get("boards").Rivals.activeSnapshotId, copy.id);
  assert.equal(data.get("plans").Rivals.length, 2);
}

console.log("game plan current-sheet and failed-write contracts passed");
