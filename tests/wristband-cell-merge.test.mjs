import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const utilsSource = await readFile(new URL("../js/utils.js", import.meta.url), "utf8");
const wristbandSource = await readFile(new URL("../js/wristband.js", import.meta.url), "utf8");

const context = vm.createContext({
  console,
  document: {
    getElementById: () => null,
    querySelector: () => null,
    querySelectorAll: () => [],
    addEventListener() {},
  },
  localStorage: { getItem: () => null, setItem() {}, removeItem() {} },
  window: {},
  wristbandCards: [],
  wbClassicColumns: 2,
  wbNumberStyle: "continuous",
  wbPlayerCardMode: false,
  RESP_POSITIONS: [],
  STORAGE_KEYS: new Proxy({}, { get: (_t, key) => String(key) }),
  storageManager: { get: (_key, fallback) => fallback, set() {}, remove() {} },
});
vm.runInContext(utilsSource, context);
vm.runInContext(wristbandSource, context);
const run = (code) => JSON.parse(JSON.stringify(vm.runInContext(code, context)));

const OFFSET = 11;

// Merge anchors: column 0 is the only legal anchor in a 2-column card.
assert.deepEqual(run("normalizeWristbandMerges([0, 2, 4], 2)"), [0, 2, 4]);
assert.deepEqual(run("normalizeWristbandMerges([1, 3], 2)"), [], "column 1 has no right neighbour");
assert.deepEqual(run("normalizeWristbandMerges([0, 1], 3)"), [0], "chained anchors are dropped");
assert.deepEqual(run("normalizeWristbandMerges([4, 4, -1, 'x'], 2)"), [4], "duplicates and invalid entries are dropped");

// Without merges the numbering is the original arithmetic.
run("wristbandCards = [{ data: [] }, { data: [] }]");
assert.equal(
  run(`getWristbandMergedCellNumber(wristbandCards, 1, 3, 40, { style: "continuous", columns: 2 })`),
  40 + 3 + OFFSET,
);

// A merge at cell 0 hides cell 1 and shifts every later visible cell down by one.
const merged = [{ data: [], merges: [0] }];
context.merged = merged;
assert.equal(
  run(`getWristbandMergedCellNumber(merged, 0, 2, 40, { style: "continuous", columns: 2 })`),
  1 + OFFSET,
  "cell 2 follows the anchor directly",
);
assert.equal(
  run(`getWristbandMergedCellNumber(merged, 0, 0, 40, { style: "continuous", columns: 2 })`),
  OFFSET,
  "the anchor keeps its own number",
);

// Earlier cards' absorbed cells also shift later cards' continuous numbers.
context.twoCards = [{ data: [], merges: [0] }, { data: [] }];
assert.equal(
  run(`getWristbandMergedCellNumber(twoCards, 1, 0, 40, { style: "continuous", columns: 2 })`),
  39 + OFFSET,
);

// The same physical indexes now count down each column on a three-column card.
context.threeColumns = [
  { data: [], merges: [0] },
  { data: [] },
];
assert.deepEqual(
  run(`[0, 2, 3, 4, 5].map((index) => getWristbandMergedCellNumber(threeColumns, 0, index, 60, { style: "continuous", columns: 3 }))`),
  [11, 50, 12, 31, 51],
);
assert.equal(
  run(`getWristbandMergedCellNumber(threeColumns, 1, 0, 60, { style: "continuous", columns: 3 })`),
  70,
  "card two starts after card one's 59 visible slots",
);

// Player cards never merge.
assert.equal(
  run(`getWristbandMergedCellNumber(merged, 0, 2, 40, { style: "continuous", columns: 2, player: true })`),
  2 + OFFSET,
);
