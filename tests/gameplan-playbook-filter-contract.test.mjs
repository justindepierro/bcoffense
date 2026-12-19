import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const read = (name) => readFile(new URL(`../js/${name}.js`, import.meta.url), "utf8");
const [utils, gamePlan, filters] = await Promise.all(["utils", "gameplan", "playbook-filters"].map(read));
const fixture = { play: "Power", formation: "Ace", personnel: "11", type: "Run" };
const a = { ...fixture, id: "a" };
const b = { ...fixture, id: "b" };
const c = { ...fixture, id: "c", formation: "Trips" };
const isolated = { ...fixture, seasonMediaIsolated: true, mediaId: "a" };
const plays = [a, b, c, isolated];
const index = { byPlay: new WeakMap(plays.map((play, i) => [play, { index: i }])) };
const context = vm.createContext({ plays, getPlaybookRuntimeIndex: () => index });
function declaration(source, name) {
  const start = source.indexOf(`function ${name}(`);
  assert.ok(start >= 0, name);
  return source.slice(start, source.indexOf("\n}", start) + 2);
}
vm.runInContext([
  ...["getStablePlaySourceId", "normalizePlayIdentityValue", "getPlayIdentityKey"].map((name) => declaration(utils, name)),
  utils.slice(utils.indexOf("const WORKFLOW_CALL_FIELDS"), utils.indexOf("function findPlayByGamePlanSignature")),
  declaration(gamePlan, "getGamePlanBoardMembership"),
].join("\n"), context);

const member = (...rows) => context.getGamePlanBoardMembership({ assignments: { Run: rows } });
assert.equal(member({ ...a, play: "Old name" })(a), true);
assert.equal(member(a)(b), false, "identical text cannot override two different IDs");
assert.equal(member(a)(isolated), false);
assert.equal(member(fixture)(a), false, "ambiguous legacy row");
assert.equal(member({ ...fixture, formation: "Trips", preferredDown: "3" })(c), true);
assert.equal(member({ ...c, id: "deleted" })(c), false, "missing ID never downgrades to a name");
assert.equal(member({ ...c, id: "row", playbookId: "c" })(c), true);
assert.match(filters, /if \(!onGamePlanBoard\(play\) && !taggedForOpponent\.has\(tagSig\)\) return false;/,
  "Playbook keeps the union of board cards and opponent tags");
console.log("Game Plan source identity, legacy ambiguity and board/tag union passed");
