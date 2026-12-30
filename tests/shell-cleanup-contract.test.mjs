/**
 * Shell cleanup contract.
 *
 * The app uses global deferred scripts plus an explicit inventory of deferred
 * opt-in features. Every runtime file must belong to exactly one of those
 * paths. The startup shell is pre-cached during install and staff workspace
 * tools are cached after staff authentication. This also prevents proven-dead
 * compatibility aliases from quietly returning.
 */

import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (relativePath) => readFile(new URL(relativePath, `file://${root}/`), "utf8");
const sort = (items) => [...items].sort();

const panelScrollSources = [
  "js/app-command.js",
  "js/play-discussion.js",
  "js/playbook-render.js",
  "js/script-add.js",
  "js/script-player.js",
  "js/script-quiz-foundation.js",
  "js/script-render.js",
  "js/tendencies.js",
  "js/wristband-cell-popup.js",
  "js/wristband-search.js",
];

const [indexHtml, serviceWorker, identitySource, playbookSource, scriptCss, scriptQuizCss, workspaceCss, appShell, appEvents, pageActions, playerPlaybookFilters, appNotifications, playerPortal, panelScrollOwners, jsEntries, cssEntries] = await Promise.all([
  source("index.html"),
  source("sw.js"),
  source("js/playbook-identity.js"),
  source("js/playbook.js"),
  source("css/script.css"),
  source("css/script-quiz.css"),
  source("css/script-workspace.css"),
  source("js/app-shell.js"),
  source("js/app-events.js"),
  source("js/page-actions.js"),
  source("js/playbook-filters.js"),
  source("js/app-notifications.js"),
  source("js/player-portal.js"),
  Promise.all(panelScrollSources.map(async (path) => ({ path, content: await source(path) }))),
  readdir(new URL("js/", `file://${root}/`)),
  readdir(new URL("css/", `file://${root}/`)),
]);

const shellScripts = [...indexHtml.matchAll(/src="(js\/[^"?]+\.js)(?:\?[^\"]*)?"/g)].map((match) => match[1]);
const cachedScripts = [...serviceWorker.matchAll(/["']\.\/(js\/[^"']+\.js)["']/g)].map((match) => match[1]);
const runtimeFiles = jsEntries.filter((name) => name.endsWith(".js")).map((name) => `js/${name}`);
const featureLoaderSource = await source("js/feature-loader.js");
const cleanupAuditSource = await source("scripts/cleanup-audit.mjs");
// feature-loader.js only references deferred assets, so every "js/x.js" literal
// (loadDeferredFeature, registerDeferredActions, registerDeferredBundle) counts.
const deferredScripts = [
  ...featureLoaderSource.matchAll(/["'](js\/[^"'?]+\.js)(?:\?[^"']*)?["']/g),
].map((match) => match[1]);
const shellStyles = [...indexHtml.matchAll(/href="(css\/[^"?]+\.css)(?:\?[^\"]*)?"/g)].map((match) => match[1]);
const staffStyles = [...indexHtml.matchAll(/data-staff-stylesheet="(css\/[^"?]+\.css)"/g)].map((match) => match[1]);
const cachedStyles = [...serviceWorker.matchAll(/["']\.\/(css\/[^"']+\.css)["']/g)].map((match) => match[1]);
const scriptStart = shellStyles.indexOf("css/script.css");
assert.deepEqual(
  shellStyles.slice(scriptStart, scriptStart + 3),
  ["css/script.css", "css/script-quiz.css", "css/script-workspace.css"],
  "Script workspace rules retain their cascade position after Quiz",
);
assert.match(workspaceCss, /#script \.script-column-headers/);
assert.doesNotMatch(scriptQuizCss, /#script\b(?!-)/, "Quiz CSS should not control Practice Script layout");
assert.match(scriptQuizCss, /\.quiz-assignment-modal/);
assert.doesNotMatch(scriptCss, /\.quiz-assignment-modal/);
const runtimeStyles = cssEntries.filter((name) => name.endsWith(".css")).map((name) => `css/${name}`);

assert.equal(new Set(shellScripts).size, shellScripts.length, "index.html loads each global runtime script once");
assert.equal(new Set(cachedScripts).size, cachedScripts.length, "sw.js pre-caches each global runtime script once");
assert.equal(new Set(deferredScripts).size, deferredScripts.length, "each deferred feature is registered once");
assert.ok(
  cleanupAuditSource.includes("js\\/[^\"'?]+\\.js"),
  "the cleanup audit extracts deferred js/* script literals (with optional cache-busting query) from feature-loader.js",
);
assert.deepEqual(sort([...shellScripts, ...deferredScripts]), sort(runtimeFiles), "every runtime JS file belongs to either the startup shell or an explicit deferred feature");
assert.deepEqual(sort(cachedScripts), sort(shellScripts), "the service worker pre-caches the complete startup shell only");
for (const deferredScript of deferredScripts) {
  assert.equal(shellScripts.includes(deferredScript), false, `${deferredScript} is not eagerly loaded by the startup shell`);
  assert.equal(cachedScripts.includes(deferredScript), false, `${deferredScript} is not pre-cached before its first use`);
}
assert.equal(
  shellScripts.indexOf("js/script-quiz-foundation.js"),
  -1,
  "the quiz suite is deferred, not eagerly loaded by the startup shell",
);
const quizBundleOrder = [
  "js/script-quiz-state.js",
  "js/script-quiz-foundation.js",
  "js/script-quiz.js",
  "js/script-quiz-media.js",
  "js/script-quiz-progress.js",
  "js/script-quiz-leaderboard.js",
  "js/player-quiz-sync.js",
  "js/player-quiz-authoritative.js",
  "js/script-quiz-assignments.js",
];
const quizBundleStart = deferredScripts.indexOf("js/script-quiz-state.js");
assert.ok(quizBundleStart >= 0, "the quiz suite is registered as a deferred bundle");
assert.deepEqual(
  deferredScripts.slice(quizBundleStart, quizBundleStart + quizBundleOrder.length),
  quizBundleOrder,
  "the deferred quiz-suite bundle loads its nine files in dependency order",
);
assert.equal(new Set([...shellStyles, ...staffStyles]).size, shellStyles.length + staffStyles.length, "index.html declares each stylesheet once");
assert.equal(new Set(cachedStyles).size, cachedStyles.length, "sw.js pre-caches each stylesheet once");
assert.deepEqual(sort([...shellStyles, ...staffStyles]), sort(runtimeStyles), "every stylesheet belongs to the shared shell or the deferred staff workspace");
assert.deepEqual(sort(cachedStyles), sort(shellStyles), "the service worker installs only shared stylesheets");
assert.match(featureLoaderSource, /querySelectorAll\("link\[data-staff-stylesheet\]"\)[\s\S]*?\.\.\.stylesheets\.map\(loadStaffWorkspaceStylesheet\)/, "staff startup loads its deferred stylesheets");
assert.match(featureLoaderSource, /type: "PRECACHE_STAFF_ASSETS",[\s\S]*?stylesheets\.map\(\(link\) => link\.dataset\.staffStylesheet\)/, "deferred staff styles are cached after staff authentication");

assert.doesNotMatch(identitySource, /setPlaybookCategoryCleanupHide/, "the retired category-cleanup no-op shim stays removed");
assert.doesNotMatch(
  appEvents,
  /case "duplicateCurrentScript"/,
  "plain delegated actions use the one generic dispatcher instead of duplicate switch ownership",
);
assert.match(
  pageActions,
  /function _paRunVerb\(verb, options = \{\}\)/,
  "Page Actions owns one shared verb executor for its hub and command-palette entries",
);
assert.doesNotMatch(
  pageActions,
  /\/\* verb target unavailable — ignore \*\//,
  "command-palette Page Actions never suppress an unavailable target",
);
assert.match(
  pageActions,
  /missing page action handler/,
  "a missing Page Action target leaves an actionable diagnostic instead of a silent no-op",
);
assert.match(
  playbookSource,
  /group\.dataset\.chipListenerBound === "true"/,
  "playbook filter-chip listeners remain idempotent across workspace hydration",
);
assert.match(
  appShell,
  /function openMobilePrimaryMore\(\)[\s\S]*?openLayer\(overlay, \{[\s\S]*?id: "mobile-primary-more",[\s\S]*?scrollElement: list,[\s\S]*?blocking: true,[\s\S]*?initialFocus: "\.mobile-primary-more-close",[\s\S]*?returnFocus: moreButton,/,
  "phone More keeps its close button in view and restores focus to its trigger",
);
assert.match(
  appShell,
  /function closeMobilePrimaryMore\(\)[\s\S]*?closeLayer\("mobile-primary-more"\)[\s\S]*?overlay\.remove\(\)/,
  "closing phone More releases shared scroll and focus ownership before removing the sheet",
);
assert.match(
  indexHtml,
  /data-action="showStorageInfo" data-auth-player-hide="true"/,
  "player accounts cannot reach storage or sync controls through the cloned phone More menu",
);
assert.match(
  indexHtml,
  /data-action="openPrintStudio" data-auth-player-hide="true"/,
  "the More menu preserves the player-safe print restriction used by the header",
);
assert.match(
  indexHtml,
  /data-mobile-player-quiz="true" data-action="showTab" data-arg="quiz"/,
  "the phone player nav exposes Quiz directly instead of requiring a broader More menu",
);
assert.match(
  indexHtml,
  /data-mobile-player-signals="true" data-action="showTab" data-arg="signals"/,
  "the phone player nav exposes published Signals directly",
);
assert.match(
  indexHtml,
  /data-mobile-tab="dashboard"[\s\S]*?data-mobile-tab="bulletinboard"[\s\S]*?data-mobile-tab="playbook"[\s\S]*?data-mobile-player-signals="true"[\s\S]*?data-mobile-tab="script"[\s\S]*?data-mobile-player-quiz="true"/,
  "the phone player nav matches the study shelf order including direct Bulletin Board access",
);
assert.match(
  indexHtml,
  /data-rail-tab="bulletinboard" aria-label="Bulletin Board"/,
  "staff can open Bulletin Board directly from the landscape iPad rail",
);
assert.match(
  appShell,
  /const isPlayer = document\.body\?\.dataset\?\.authRole === "player";[\s\S]*?playerQuiz\.hidden = !isPlayer;[\s\S]*?playerSignals\.hidden = !isPlayer;[\s\S]*?more\.hidden = isPlayer;/,
  "the mobile shell swaps staff More for player-only Signals and Quiz destinations by role",
);
const responsiveCss = await readFile(new URL("css/responsive.css", `file://${root}/`), "utf8");
assert.match(
  responsiveCss,
  /\.mobile-primary-nav \{[\s\S]*?grid-auto-flow: column;[\s\S]*?grid-auto-columns: minmax\(0, 1fr\)/,
  "the phone bottom nav sizes its columns from visible buttons so the row stays centered",
);
assert.match(
  responsiveCss,
  /\.mobile-primary-nav button\[hidden\] \{ display: none; \}/,
  "hidden phone nav buttons do not reserve a grid slot",
);
assert.match(
  playerPlaybookFilters,
  /id: "player-playbook-filters"[\s\S]*?blocking: true,[\s\S]*?onEscape: \(\) => closePlayerPlaybookFilters\(\)/,
  "the player filter overlay owns a blocking layer and has one explicit Escape close path",
);
for (const [source, layerId, closeCall] of [
  [appShell, "mobile-primary-more", "closeMobilePrimaryMore"],
  [appNotifications, "notification-drawer", "closeNotifDrawer"],
  [playerPortal, "playerPortalOverlay", "closePlayerPortal"],
]) {
  assert.match(
    source,
    new RegExp(`id: "${layerId}"[\\s\\S]*?blocking: true,[\\s\\S]*?onEscape: \\(\\) => ${closeCall}\\(\\)`),
    `${layerId} has an explicit, local Escape dismissal path`,
  );
}
for (const selector of [
  "play-readiness-quick-score",
  "player-leaderboard-quiz-launcher",
  "play-readiness-badge--trusted",
  "play-readiness-badge--ready",
  "pr-confidence--trusted",
  "pr-confidence--ready",
  "pr-confidence--needs",
  "pr-confidence--risk",
  "play-readiness-widget--trusted",
  "play-readiness-widget--ready",
  "play-readiness-widget--needs",
  "play-readiness-widget--risk",
]) {
  assert.equal(
    `${scriptCss}\n${scriptQuizCss}\n${workspaceCss}`.includes(selector),
    false,
    `${selector} is retired and should stay out of the Script and Quiz styles`,
  );
}

assert.match(
  appShell,
  /function scrollElementWithinPanel\(el, opts = \{\}\)/,
  "the app shell owns the one safe panel-scroll primitive",
);
for (const { path, content } of panelScrollOwners) {
  assert.doesNotMatch(
    content,
    /\.scrollIntoView\(/,
    `${path} must use scrollElementWithinPanel so it cannot move desktop app chrome`,
  );
  assert.match(
    content,
    /scrollElementWithinPanel\(/,
    `${path} retains its scoped in-panel navigation behavior`,
  );
}
assert.doesNotMatch(
  appShell,
  /activeCard\.scrollIntoView|row\?\.scrollIntoView/,
  "app-shell keyboard and coach-mode navigation must use scoped panel scrolling",
);
const callSheetSmart = await source("js/callsheet-smart.js");
const callSheetPickerRuntime = await source("js/callsheet-picker-runtime.js");
const callSheetDisplay = await source("js/callsheet-display.js");
const playPresentation = await source("js/play-presentation.js");
assert.doesNotMatch(callSheetSmart, /function toggleScouting\(/, "the unused Call Sheet scouting alias stays retired");
assert.doesNotMatch(callSheetPickerRuntime, /function closeCsSuggestOverlay\(/, "smart-suggestion dismissal belongs to the Smart Suggestions owner");
assert.doesNotMatch(callSheetPickerRuntime, /function closeCsManagePresets\(/, "display-preset dismissal belongs to the Display owner");
assert.match(callSheetSmart, /function closeCsSuggest\(options = \{\}\)/, "Smart Suggestions owns its direct close action without an overlay-suffix alias");
assert.match(callSheetDisplay, /function closeCsManagePresets\(options = \{\}\)/, "Display presets own their direct close action");
assert.doesNotMatch(appShell, /_initPlayerSwipeNav|PLAYER_TABS = \["dashboard", "playbook", "script"\]/, "mobile page swipes never change player tabs");
assert.match(playPresentation, /function handlePlayPresentationTouchStart\(event\)/, "Swipe View retains its dedicated play-navigation touch handler");
assert.match(playPresentation, /PLAY_PRESENTATION_SWIPE_MIN_DISTANCE/, "only Swipe View owns horizontal swipe thresholds");
assert.match(playPresentation, /function getPlayPresentationHeaderTitle\(item\)/, "Swipe View owns a plain-text pinned play title for portrait study");
assert.match(playPresentation, /nextIndex >= itemCount[\s\S]*playPresentationState\.source === "script"[\s\S]*showPlayPresentationSlide\(0\)/, "finishing a script restarts that same packet instead of escaping into another source");
assert.match(playPresentation, /let playPresentationTeleHistory = \[\][\s\S]*?let playPresentationTeleHistoryIndex = 0/, "Swipe View keeps a session-local telestrator history cursor");
assert.match(playPresentation, /function redoPlayPresentationTele\(\)[\s\S]*?playPresentationTeleHistoryIndex \+= 1[\s\S]*?rebuildPlayPresentationTeleFromHistory\(\)/, "telestrator redo restores the next reversible action");
assert.match(playPresentation, /function clearPlayPresentationTele\(\)[\s\S]*?commitPlayPresentationTeleAction\(\{ type: "clear" \}\)/, "Clear Board is recorded as an undoable telestrator action");
assert.match(playPresentation, /function resetPlayPresentationTeleBoard\(\)[\s\S]*?playPresentationTeleHistory = \[\]/, "play changes reset the session-local telestrator history safely");
assert.match(playPresentation, /PLAY_PRESENTATION_TELE_MAX_HISTORY_ACTIONS = 120/, "telestrator history is bounded for long presenter sessions");
assert.match(playPresentation, /PLAY_PRESENTATION_TELE_MAX_POINTS_PER_STROKE = 900/, "telestrator strokes are bounded for long Pencil or touch gestures");
assert.match(playPresentation, /canvas\.addEventListener\("lostpointercapture", finishStroke\)/, "a lost pointer capture safely finishes the active telestrator stroke");
assert.match(playPresentation, /event\.key\.toLowerCase\(\) === "y"[\s\S]*?redoPlayPresentationTele\(\)/, "standard Ctrl\/Cmd+Y redo is supported while telestration is active");
assert.match(indexHtml, /id="playPresentationTitle" class="pp-header-play-title"/, "presentation markup reserves a persistent header title outside the scrollable study body");
assert.match(indexHtml, /id="playPresentationTeleRedo" data-action="redoPlayPresentationTele"/, "presentation markup exposes a telestrator redo control");
assert.match(indexHtml, /id="playPresentationTeleClear" data-action="clearPlayPresentationTele"[\s\S]*?>Clear</, "presentation markup exposes an explicit Clear Board control");
assert.match(indexHtml, /id="playPresentationTeleExport" data-action="exportPlayPresentationTeleJpg"[\s\S]*?>⬇ JPG</, "presentation markup exposes a local JPG export control");
assert.match(playPresentation, /function exportPlayPresentationTeleJpg\(\)[\s\S]*?context\.drawImage\(diagram[\s\S]*?context\.drawImage\(markup[\s\S]*?output\.toBlob\(/, "telestrator JPG export composites the rendered diagram and markup locally");
assert.match(playPresentation, /const filename = .*getPlayPresentationImageBasename\(\).*telestration\.jpg.*;[\s\S]*?output\.toBlob\([\s\S]*?downloadPlayPresentationBlob\(blob, filename\)/, "telestrator JPG export retains the play name when encoding completes after navigation");
assert.match(indexHtml, /id="playPresentationTeleStatus" aria-live="polite"/, "telestrator announces destructive and recovery actions to assistive technology");

const gamePlanIndexCards = await source("js/gameplan-index-cards.js");
const gamePlanSnapshots = await source("js/gameplan-snapshots.js");
assert.match(featureLoaderSource, /const STAFF_WORKSPACE_SCRIPTS = \[[^\]]*"js\/gameplan-index-cards\.js"/, "the Game Plan 4×6 index-card builder loads with staff workspace tools");
assert.match(gamePlanIndexCards, /function printGamePlanIndexCards\(preview = false\)[\s\S]*?@page \{ size: 4in 6in/, "index cards print as exact 4×6 front/back pages");
assert.match(gamePlanIndexCards, /function _gpIndexCardAddBucket\(\)[\s\S]*?GP_BUCKET_TEMPLATES/, "index cards reuse the normal Game Plan bucket suggestions");
assert.match(gamePlanIndexCards, /function _gpIndexCardBucketPlays\(board, bucket\)[\s\S]*?board\.assignments/, "index cards remain linked to active Game Plan bucket plays");
assert.match(gamePlanSnapshots, /indexCards: safeDeepClone\(board\.indexCards \|\| \[\]\)/, "Game Plan snapshots preserve index-card layouts");

console.log("shell cleanup contract: runtime asset inventory and retired aliases passed");
