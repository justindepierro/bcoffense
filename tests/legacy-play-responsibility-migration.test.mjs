import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Loads the real utils.js so the migration helper runs exactly as shipped.
const sandbox = { console, Date, Math, JSON, structuredClone, URL, Promise };
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync("js/utils.js", "utf8"), sandbox, { filename: "js/utils.js" });

const migrate = (play) => JSON.parse(JSON.stringify(sandbox.migrateLegacyPlayResponsibilities(play)));

// Legacy QB text moves to respQ (the roster key) when the roster column is empty.
assert.deepEqual(migrate({ respQB: "Read the safety", respQ: "" }), { respQ: "Read the safety" });
// Legacy RB text moves to the F roster column.
assert.deepEqual(migrate({ respRB: "Lead block" }), { respF: "Lead block" });
// Matching text collapses to the roster key with no loss.
assert.deepEqual(migrate({ respQB: "Same", respQ: "Same" }), { respQ: "Same" });
// A differing conflict keeps the legacy column so nothing is silently dropped.
assert.deepEqual(
  migrate({ respQB: "Old read", respQ: "New read" }),
  { respQB: "Old read", respQ: "New read" },
);
// Empty legacy keys are removed; unrelated keys such as respT are untouched.
assert.deepEqual(migrate({ respQB: "  ", respT: "Tackle" }), { respT: "Tackle" });
