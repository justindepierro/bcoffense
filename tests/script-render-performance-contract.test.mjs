import assert from "node:assert/strict";
import { runInNewContext } from "node:vm";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = await readFile(new URL("js/script-render.js", `file://${root}/`), "utf8");
assert.match(
  source,
  /function renderScriptContent\(container, renderContext, profile = null\)[\s\S]*?const markupStartedAt = profile \? performance\.now\(\) : 0;[\s\S]*?profile\.contentMarkupMs = performance\.now\(\) - markupStartedAt;[\s\S]*?const domStartedAt = profile \? performance\.now\(\) : 0;[\s\S]*?profile\.contentDomMs = performance\.now\(\) - domStartedAt;/,
  "the Script profiler separates markup construction from DOM insertion",
);
assert.match(
  source,
  /"contentMs",[\s\S]*?"contentMarkupMs",[\s\S]*?"contentDomMs"/,
  "Script profiler summaries retain both content sub-stage measurements",
);
assert.match(
  source,
  /function renderScriptRows\(renderContext, profile = null\)[\s\S]*?profile\.periodHeaderMarkupMs \+= performance\.now\(\) - headerStartedAt;[\s\S]*?profile\.playRowMarkupMs \+= performance\.now\(\) - rowStartedAt/,
  "the Script profiler isolates row and period-header markup work",
);
assert.match(
  source,
  /profile\.playerAssignmentMarkupMs \+= performance\.now\(\) - playerAssignmentStartedAt;[\s\S]*?profile\.readinessMarkupMs \+= performance\.now\(\) - readinessStartedAt/,
  "the Script profiler distinguishes lineup and readiness markup from the rest of each row",
);

const playerSource = await readFile(new URL("js/script-players.js", `file://${root}/`), "utf8");
const availableSource = await readFile(new URL("js/script-available.js", `file://${root}/`), "utf8");
assert.match(
  source,
  /const scriptPlayerRenderCache = \{[\s\S]*?playerOptionMarkupBySelectedId: new Map\(\),[\s\S]*?playerDisplayById: new Map\(\),/,
  "a Script render owns fresh roster-markup caches",
);
assert.match(
  source,
  /buildScriptPlayerAssignmentGrid\(play, index, playLabel, opts, scriptPlayerRenderCache\)/,
  "a Script render passes its roster-markup cache to every lineup grid",
);
assert.match(
  playerSource,
  /function buildScriptPlayerAssignmentGrid\(play, index, playLabel, opts = \{\}, renderCache = null\)[\s\S]*?playerOptionMarkupBySelectedId[\s\S]*?playerDisplayById[\s\S]*?getPlayerOptionMarkup\(assignments\[slot\.key\] \|\| ""\)/,
  "lineup rendering reuses roster option and player-label markup only within the current render",
);
assert.match(
  availableSource,
  /function scoreScriptPlaySearchQuery\(play, query\)[\s\S]*?function scoreScriptPlaySearch\(play, search\) \{[\s\S]*?scoreScriptPlaySearchQuery\(play, parseScriptSearchQuery\(search\)\)/,
  "the public Script search scorer retains its search-string behavior",
);
assert.match(
  availableSource,
  /function renderAvailablePlays\(\)[\s\S]*?const searchQuery = search \? parseScriptSearchQuery\(search\) : null;[\s\S]*?scoreScriptPlaySearchQuery\(candidate, searchQuery\)[\s\S]*?const searchScore = Math\.max/,
  "available-play filtering parses one search query per render and scores coherent approved personnel versions",
);


const timeline = {};
const sandbox = {
  window: {},
  document: { getElementById: (id) => id === "scriptTimeline" ? timeline : null },
  script: [
    { isSeparator: true, id: "open", label: "Open", minutes: 6 },
    { type: "Run", reps: 3, preferredDown: "1", preferredDistance: "Short" },
    { type: "Pass", reps: 1, preferredSituation: "Goal line" },
  ],
  UI_COLORS: { periodDefault: "#123456" },
  createRAFRenderer: (fn) => fn,
  classifyRunPass: (type) => type.toLowerCase(),
  getScriptPlanningPlay: (row) => row,
  getScriptRepCount: (row) => Number(row.reps) || 1,
  escapeHtml: String,
  scriptWristband: null,
  getPeriodPersonnelVisibilityState: () => assert.fail("the timeline does not need lineup state"),
  buildScriptPlayerAssignmentGrid: () => assert.fail("player cards must skip coach assignments"),
  renderPlayReadinessScriptWidget: () => assert.fail("player cards must skip coach scoring"),
};
const utils = await readFile(new URL("../js/utils.js", import.meta.url), "utf8");
const ordinal = utils.indexOf("function formatDownOrdinal(");
runInNewContext(utils.slice(utils.indexOf("const PLAY_PREFERENCES"), utils.indexOf("function playPreferenceMatches")) +
  utils.slice(ordinal, utils.indexOf("\n}", ordinal) + 2), sandbox);
runInNewContext(source, sandbox);
runInNewContext(await readFile(new URL("../js/script-timeline.js", import.meta.url), "utf8"), sandbox);
sandbox.renderScriptTimeline();
assert.equal(timeline.hidden, true);
sandbox.script.push({ isSeparator: true, id: "finish", label: "Finish", minutes: 4 });
sandbox.renderScriptTimeline();
assert.equal(timeline.hidden, false);
assert.match(timeline.innerHTML, /Open, 2 plays, 4 reps, 6 minutes, 75% run and 25% pass by reps\. Top situations: 1st Short, Goal line/);
assert.match(timeline.innerHTML, /60% of practice time/);
assert.match(timeline.innerHTML, /data-action="jumpToPeriod" data-arg="finish"/);

for (const user of [{ role: "player" }, { role: "coach", managedCoach: true }]) {
  sandbox.getCurrentAuthUser = () => user;
  const card = sandbox.renderScriptPlayRow(sandbox.script[1], 1, 1, {
    opts: {},
    getCachedFullCall: () => "Trips Counter",
    getCachedSummaryText: () => "Counter",
    getCachedHashOptions: () => assert.fail("player cards must skip hash controls"),
  });
  assert.match(card, /script-item--player/);
  assert.match(card, /Trips Counter/);
  assert.match(card, /3 reps/);
  assert.doesNotMatch(card, /bulk-select-cb|play-readiness-widget/);
}

console.log("Script render profiling contract passed");
