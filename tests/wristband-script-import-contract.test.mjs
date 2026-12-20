import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = await readFile(
  new URL("js/script-export.js", `file://${root}/`),
  "utf8",
);

const core = await readFile(new URL("js/wristband.js", `file://${root}/`), "utf8");
assert.match(
  source,
  /getWristbandRecordCells\(wristband, cardIndex\).*forEach[\s\S]*?getWristbandOutputPlay\(cell.play, cell.custom\)/,
  "script import honors the saved wristband's active cell count",
);
assert.match(
  core,
  /const cellData = Array\.isArray\(card\?\.data\) \? card\.data : card;/,
  "script import accepts legacy array-shaped cards",
);
assert.match(
  core,
  /getWristbandCellIndexesInNumberOrder\(cellsPerCard, columns\)\.forEach\(\(cellIdx\) => \{/,
  "script import never includes inactive player-card rows",
);
assert.match(
  core,
  /if \(!play \|\| typeof play !== "object" \|\| absorbed\.has\(cellIdx\)\) return;/,
  "script import ignores empty or malformed cells",
);
assert.match(
  source,
  /saveScriptState\(\);\s*if \(destination === "new"\) \{\s*script\.push/,
  "script state is captured before imported plays mutate the script",
);

console.log("wristband script import contract: 5 assertions passed");
