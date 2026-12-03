import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../js/wristband.js", import.meta.url), "utf8");

function section(start, end) {
  const first = source.indexOf(start);
  const last = source.indexOf(end, first);
  assert(first >= 0 && last > first, `missing section ${start}`);
  return source.slice(first, last);
}

const sandbox = vm.createContext({
  WB_ROWS: 20,
  CELLS_PER_CARD: 40,
  Number, Array, String, Set,
  wbPlayerCardMode: false,
  removeVowels: (text) => String(text).replace(/[aeiou]/gi, ""),
});
const api = vm.runInContext(`
  ${section("// A classic card is WB_ROWS rows", "let wbSelectedTempos")}
  ${section("const WB_WORD_RULE_TOKEN_FIELDS", "// The words a coach can individually hide")}
  ${source.slice(source.indexOf("function getWristbandRecordColumns("))}
  ({ normalizeWbWordRules, applyWbWordRules, normalizeWristbandColumns, getWristbandColumnCount,
     getActiveWristbandCellCount, getWristbandCardDataLength, padWristbandCardData,
     getWristbandRecordColumns, getWristbandRecordCellCount,
     setColumns(value) { wbClassicColumns = value; }, setPlayer(value) { wbPlayerCardMode = value; } })
`, sandbox);

// ---- word rules ----
const rules = api.normalizeWbWordRules([
  { t: "play", i: 2, w: "Right", a: "hide" },
  { t: "play", i: 2, w: "Duplicate", a: "vowels" }, // one rule per word position
  { t: "formation", i: 0, w: "Trips", a: "vowels" },
  { t: "personnel", i: 0, w: "11", a: "hide" }, // not an editable component
  { t: "play", i: -1, w: "x", a: "hide" },
  { t: "play", i: 0, w: "Inside", a: "explode" },
  { t: "play", i: 1, w: "  ", a: "hide" },
]);
assert.equal(JSON.stringify(rules), JSON.stringify([
  { t: "play", i: 2, w: "Right", a: "hide" },
  { t: "formation", i: 0, w: "Trips", a: "vowels" },
]), "only valid, unique rules for editable components survive");
assert.equal(api.normalizeWbWordRules(null).length, 0);

const custom = { wordRules: rules };
assert.equal(api.applyWbWordRules("play", "Inside Zone Right", custom), "Inside Zone", "a hidden word disappears");
assert.equal(api.applyWbWordRules("formation", "Trips Right", custom), "Trps Right", "vowels are removed from one word only");
assert.equal(api.applyWbWordRules("play", "Inside Zone Left", custom), "Inside Zone Left", "a rule for another word never hides the wrong word");
assert.equal(api.applyWbWordRules("motion", "Jet", custom), "Jet", "other components are untouched");
assert.equal(api.applyWbWordRules("play", "", custom), "");
assert.equal(api.applyWbWordRules("play", "Inside Zone Right", {}), "Inside Zone Right");
assert.equal(
  api.applyWbWordRules("play", "Right", { wordRules: [{ t: "play", i: 0, w: "Right", a: "hide" }] }),
  "",
  "hiding the only word leaves nothing to render",
);

// ---- columns ----
assert.equal(api.normalizeWristbandColumns(3), 3);
assert.equal(api.normalizeWristbandColumns("3"), 3);
assert.equal(api.normalizeWristbandColumns(7), 2);
assert.equal(api.normalizeWristbandColumns(undefined), 2);
assert.equal(api.getActiveWristbandCellCount(), 40);
api.setColumns(3);
assert.equal(api.getWristbandColumnCount(), 3);
assert.equal(api.getActiveWristbandCellCount(), 60);
assert.equal(api.getWristbandCardDataLength(), 60);
api.setPlayer(true);
assert.equal(api.getWristbandColumnCount(), 2, "player cards stay two-column");
assert.equal(api.getActiveWristbandCellCount(), 20);
assert.equal(api.getWristbandCardDataLength(), 40, "player cards keep the 40-slot data shape");
api.setPlayer(false);

const padded = api.padWristbandCardData(Array(40).fill(null).map((_, i) => (i === 39 ? { play: "old" } : null)));
assert.equal(padded.length, 60);
assert.equal(padded[39].play, "old");
assert.equal(api.padWristbandCardData(Array(60).fill(null), 40).length, 60, "padding never shrinks a card");
assert.equal(api.padWristbandCardData(undefined).length, 60);

// Records saved before the 3-column layout infer it from their shape.
assert.equal(api.getWristbandRecordColumns({ wristbandType: "classic", cards: [{ data: Array(40).fill(null) }] }), 2);
assert.equal(api.getWristbandRecordColumns({ wristbandType: "classic", cards: [{ data: Array(60).fill(null) }] }), 3);
assert.equal(api.getWristbandRecordColumns({ wristbandType: "classic", wristbandColumns: 3, cards: [] }), 3);
assert.equal(api.getWristbandRecordColumns({ wristbandType: "player", wristbandColumns: 3 }), 2);
assert.equal(api.getWristbandRecordCellCount({ wristbandType: "player" }), 20);
assert.equal(api.getWristbandRecordCellCount({ wristbandType: "classic", wristbandColumns: 3 }), 60);

console.log("wristband cell display contract: word rules and 3-column helpers passed");
