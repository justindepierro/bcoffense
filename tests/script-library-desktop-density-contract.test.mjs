import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const css = await readFile(new URL("css/script.css", `file://${root}/`), "utf8");

const desktopStart = css.indexOf("/* Desktop Script library: filters are reference controls");
const desktopEnd = css.indexOf("/* Density + scroll polish", desktopStart);
assert.ok(desktopStart >= 0 && desktopEnd > desktopStart, "Script defines a dedicated desktop library-density block");
const block = css.slice(desktopStart, desktopEnd);

assert.match(block, /body:not\(\.is-mobile-screen\):not\(\[data-auth-role="player"\]\)[\s\S]*?grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/, "desktop advanced filters use a compact two-column matrix");
assert.match(block, /\.checkbox-filters-title\s*\{[\s\S]*?min-height:\s*28px/, "desktop filter disclosures do not retain touch-sized rows");
assert.match(block, /\.filters\.filters-compact[\s\S]*?select\s*\{[\s\S]*?height:\s*32px/, "desktop formation and base-play selects have compact deliberate height");
assert.doesNotMatch(block, /is-mobile-screen\)\s*#script/, "desktop density rules do not target the mobile shell");

const displayOptions = await readFile(new URL("js/script-display-options.js", `file://${root}/`), "utf8");
assert.match(displayOptions, /coachGridLibraryVersion\s*=\s*2/, "existing desktop layouts migrate once to the play-first library default");
assert.match(displayOptions, /needsCoachGridLibraryDefault\s*\?\s*true/, "the migrated default starts with advanced filters collapsed");

assert.match(css, /body:not\(\.is-mobile-screen\):not\(\[data-auth-role="player"\]\) #script \.script-sidebar-panel\s*\{[^}]*overflow-y:\s*auto/, "the desktop library sidebar owns vertical scrolling");
assert.match(css, /#script \.available-plays-container\s*\{[^}]*overflow:\s*visible/, "library results flow within the desktop sidebar");
assert.match(css, /#script \.script-section-head \.script-toolbar\s*\{[^}]*grid-column:\s*1\s*\/\s*-1[^}]*grid-row:\s*2/, "narrow desktop gives search and sort a full-width command row");
assert.match(css, /#script \.script-toolbar\s*\{[^}]*grid-column:\s*5[^}]*grid-row:\s*1[^}]*grid-template-columns:\s*max-content minmax\(210px, 1fr\) minmax\(170px, 0.8fr\)/, "wide desktop reserves search and sort space in the command strip");

const shared = await readFile(new URL("js/script-shared.js", `file://${root}/`), "utf8");
assert.match(shared, /function toggleScriptPlayRail\(\)[\s\S]*?const openingLibrary = scriptPlayRailCollapsed;[\s\S]*?filtersCollapsed = true;[\s\S]*?applyScriptFiltersCollapsedState\(\)/, "every reopened library returns to the results-first collapsed-filter state");

const timeline = await readFile(new URL("js/script-timeline.js", `file://${root}/`), "utf8");
assert.match(timeline, /class="script-timeline-jump" data-action="jumpToPeriod"/, "timeline cards have a direct period jump action");
assert.doesNotMatch(timeline, /Manage in period|class="script-timeline-actions"/, "timeline cards omit the redundant management status");

const render = await readFile(new URL("js/script-render.js", `file://${root}/`), "utf8");
assert.match(render, /function renderPeriodHeaderMoreMenu[\s\S]*?data-action="duplicatePeriod"[\s\S]*?data-action="printPeriod"/, "period utilities are available from one explicit More menu");
assert.match(render, /function renderScriptPlayControls[\s\S]*?data-action="openScriptPresentation"[\s\S]*?<details class="script-row-actions">[\s\S]*?data-action="removeFromScript"/, "row study remains direct while secondary row utilities use progressive disclosure");

const index = await readFile(new URL("index.html", `file://${root}/`), "utf8");
assert.match(index, /class="script-stats-bar"[\s\S]*?id="statPlays"[\s\S]*?id="statReps"[\s\S]*?id="statTime"/, "Script totals are visible in the compact stats bar");
assert.match(index, /class="script-toolbar [^"]*"[\s\S]*?id="scriptSortField"[\s\S]*?id="scriptSearchBox"/, "sort and search are direct toolbar controls");
assert.match(index, /id="scriptToolsDrawer" role="dialog" aria-modal="true"/, "secondary Script tools have a dedicated dialog");
assert.match(css, /\.script-tools-drawer\s*\{[^}]*position:\s*fixed/, "Workspace Tools overlays the practice workspace");

console.log("script library desktop density contract passed");
