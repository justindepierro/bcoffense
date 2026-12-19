import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (relativePath) => readFile(new URL(relativePath, `file://${root}/`), "utf8");

const [scriptStorage, scriptPlayer, presentation, cloudSync, workspaceSync, notifications, dashboardRender] = await Promise.all([
  source("js/script-storage.js"),
  source("js/script-player.js"),
  source("js/play-presentation.js"),
  source("js/cloud-sync.js"),
  source("js/workspace-sync.js"),
  source("js/app-notifications.js"),
  source("js/dashboard-render.js"),
]);
const scriptQuiz = await source("js/script-quiz.js");
const playbookRender = await source("js/playbook-render.js");
const playerPortal = await source("js/player-portal.js");
const appNavigation = await source("js/app-navigation.js");
const storage = await source("js/storage.js");

assert.match(
  scriptStorage,
  /async function saveScript\(\)[\s\S]*?if \(!storageManager\.set\(STORAGE_KEYS\.SAVED_SCRIPTS, savedScripts\)\)[\s\S]*?finalizeScriptSave\(existing\);[\s\S]*?await recordPlayerPublishStatus\("scripts",[\s\S]*?awaitCompletion: true/s,
  "a player-visible script is persisted before its player release is requested",
);
assert.match(
  scriptPlayer,
  /async function recordPlayerPublishStatus[\s\S]*?awaitCompletion: opts\.awaitCompletion === true[\s\S]*?return publishResult !== false/s,
  "player publish receipts can wait for the canonical release result",
);
assert.match(
  scriptPlayer,
  /queuedLabel: "Player update queued — publishing shortly"[\s\S]*?runningLabel: "Publishing update to players\.\.\."[\s\S]*?errorLabel: "Player update needs attention — saved on this device"/,
  "the coach-facing player handoff status explains queueing, publishing, and the safe failure state",
);
assert.doesNotMatch(
  scriptPlayer,
  /completeWorkspaceSyncJob\(publishJobKey, \{ label: "Player publish updated" \}\)/,
  "a queued player receipt is not incorrectly marked complete before the cloud commit",
);
assert.match(
  scriptPlayer,
  /visibility: savedScript\.playerVisible \? "published" : "unpublished"/,
  "both publishing and removing a script request a fresh player release",
);
assert.match(
  scriptPlayer,
  /const publishConfirmed = await recordPlayerPublishStatus\("scripts",[\s\S]*?if \(!publishConfirmed\)[\s\S]*?Player access will update automatically when Team Sync reconnects\./,
  "a failed player-release handoff is saved locally but never misrepresented as available to players",
);
assert.match(
  scriptPlayer,
  /const requestedId = id !== undefined && id !== null \? String\(id\)\.trim\(\) : "";[\s\S]*?if \(requestedId\) \{[\s\S]*?return presentPublishedPlayerScript\(requestedId\);[\s\S]*?if \(loadedPlayCount > 0\)/s,
  "an explicit player launcher choice loads that published script instead of reopening stale in-memory plays",
);
assert.match(
  scriptPlayer,
  /const returnContext = \{[\s\S]*?tab: typeof currentActiveTab === "string" \? currentActiveTab : "",[\s\S]*?openScriptPresentation\(undefined, \{ returnContext \}\)/,
  "opening a published player script captures the launching tab before it loads the temporary script view",
);
assert.match(
  presentation,
  /function openScriptPresentation\(scriptIndex, options = \{\}\)[\s\S]*?openPlayPresentation\([\s\S]*?options,/,
  "script presentation forwards a caller return context into the shared presenter",
);
assert.match(
  presentation,
  /const returnContext = playPresentationState\.returnContext;[\s\S]*?showTab\(returnContext\.tab\)/,
  "closing a launched presentation restores the originating allowed tab instead of leaving a temporary script page open",
);
assert.match(
  cloudSync,
  /function requestImmediateTeamPublish\(reason = "substantial-update", opts = \{\}\)[\s\S]*?opts\.awaitCompletion === true[\s\S]*?waitForPendingWorkspaceSyncLedger\(context\.teamId\)[\s\S]*?return flushCloudAutoPush\(\)/s,
  "a substantial update can force and await its canonical workspace commit",
);
assert.match(
  cloudSync,
  /function flushCloudAutoPush\(\) \{[\s\S]*?cloudAutoPushFlushContext\?\.key === context\.key[\s\S]*?trackWorkspaceWriter[\s\S]*?flushCloudAutoPushInternal\(context, assertReady\)/,
  "overlapping coach and player publish requests join one in-flight canonical commit only within the same secure auth context",
);
assert.match(cloudSync, /function getPlayerReleaseReceipt[\s\S]*?revision: String\(release/,
  "player receipts include the immutable Cloudflare release revision");
assert.match(cloudSync, /releaseRevision: playerRelease\.revision/,
  "publish activity records the exact player release revision");
assert.match(cloudSync, /window\.completePlayerPublishJobs\(\{ label: playerRelease\.label \}\)/,
  "automatic completion runs only after the team publish has a receipt");
assert.match(
  cloudSync,
  /PLAYER_RELEASE_REFRESH_INTERVAL_MS = 15 \* 1000/,
  "an open player app revalidates an ETag-backed release on a fast, ETag-backed cadence",
);
assert.match(
  cloudSync,
  /err\?\.status === 404[\s\S]*?return \{ ok: true, status: "waiting", message: "No practice published yet" \}/,
  "a team without a published release is a normal waiting state, not a failed player sync",
);
assert.match(
  dashboardRender,
  /const waitingForPractice = state\.result\?\.data\?\.status === "waiting"[\s\S]*?Waiting for coach to publish[\s\S]*?No practice is published to your team yet/,
  "Player Home gives the no-practice state a clear, non-error explanation",
);
assert.match(
  dashboardRender,
  /const practiceAction = featuredScript[\s\S]*?: 'data-action="refreshPlayerTeamApp"';[\s\S]*?Check for Practice/,
  "an empty player release refreshes safely instead of routing into an empty practice workspace",
);
assert.match(
  scriptQuiz,
  /key: "diagram-flash"[\s\S]*?label: "Diagram Flash Cards"[\s\S]*?disabled: !hasDiagram/,
  "players can choose a diagram-only flashcard mode only when released script diagrams exist",
);
assert.match(
  scriptQuiz,
  /if \(_quizMode === "diagram-flash"\)[\s\S]*?type: "diagram_flash"[\s\S]*?prompt: "Name this play, then flip to check\."/,
  "diagram flashcards use a self-check flip rather than inventing a scored answer",
);
assert.match(
  scriptQuiz,
  /Flip the card to check the call first\.[\s\S]*?question\.type === "diagram_flash" && !_quizRevealed/,
  "a flashcard must be flipped before the player can advance past it",
);
assert.match(
  scriptQuiz,
  /Play diagram with the title area hidden until you reveal the answer\.[\s\S]*?revealButton\.textContent = isFlashcard \? "Flip Card" : "Show Play Call"/,
  "flashcards do not leak the call through hidden accessibility copy and label their reveal action clearly",
);
assert.match(
  scriptQuiz,
  /function _getPlayerQuizRecommendation[\s\S]*?modes\.find\(\(entry\) => entry\.key === "quick" && !entry\.disabled\)[\s\S]*?function startRecommendedPlayerQuiz\(\)[\s\S]*?_renderPlayerQuizHub\(\);/,
  "the recommended study adapts to weak areas but still falls back to Quick Hits and only pre-selects the hub so players choose focused modes deliberately",
);
assert.match(
  cloudSync,
  /PLAYER_RELEASE_REQUEST_TIMEOUT_MS = 12 \* 1000[\s\S]*?controller\.abort\(\)[\s\S]*?signal: controller\?\.signal[\s\S]*?PLAYER_RELEASE_TIMEOUT/s,
  "a suspended mobile release request is aborted and can recover on the next foreground check",
);
assert.match(
  cloudSync,
  /CLOUD_AUTO_PUSH_SERVER_RETRY_MS = 15 \* 1000[\s\S]*?function getCloudServerRetryDelay[\s\S]*?Number\(err\?\.status\) >= 500[\s\S]*?getCloudServerRetryDelay/,
  "a transient Cloudflare service failure backs off safely while local data stays protected",
);
assert.match(
  cloudSync,
  /document\.addEventListener\("visibilitychange"[\s\S]*?force: currentUser\?\.role === "player"[\s\S]*?window\.addEventListener\("pageshow", \(event\) => \{[\s\S]*?if \(!event\.persisted\) return;[\s\S]*?refreshTeamWorkspaceOnForeground\(\{ force: true, quiet: true \}\)/s,
  "a player revalidates immediately after returning from a locked or BFCache-resumed mobile app",
);
assert.match(
  cloudSync,
  /function getPlayerReleaseReloadTab\(opts = \{\}\)[\s\S]*?const activeTab = String\([\s\S]*?return activeTab;[\s\S]*?return "dashboard";/,
  "a new player release preserves the current allowed study tab instead of forcing Dashboard",
);
assert.doesNotMatch(
  cloudSync,
  /const targetTab = opts\.navigate === false \? "" : "dashboard";/,
  "player release refreshes cannot unconditionally displace a player to Dashboard",
);
assert.match(
  cloudSync,
  /let pendingPlayerReleaseApply = null;[\s\S]*?if \(presentationOpen\) \{[\s\S]*?pendingPlayerReleaseApply = \{\s*release: fetched\.release,\s*etag: fetched\.etag,[\s\S]*?authContext,[\s\S]*?document\.addEventListener\("play-presentation-closed"[\s\S]*?applyPlayerRelease\(pending\.release, pending\.opts, pending\.authContext\)/,
  "a new player release is deferred while Swipe View is open and applied only for the player session that fetched it",
);
assert.match(
  cloudSync,
  /if \(response\.status === 401\) \{[\s\S]*?bc-auth-session-required/,
  "a player-release 401 enters the centralized secure-session recovery path instead of leaving a stale study shell",
);
assert.match(
  scriptPlayer,
  /function showPlayerPracticeLanding\(\)[\s\S]*?script-player-practice-landing/,
  "a player release refresh returns the Script route to the player Practice landing rather than coach workspace chrome",
);
assert.match(
  scriptPlayer,
  /const defaultScript = getDefaultPlayerPublishedScript\(\);[\s\S]*?const featuredScript =[\s\S]*?const archivedScripts = visibleScripts\.filter[\s\S]*?player-practice-archive/,
  "the player Practice route promotes one current packet and keeps prior releases in a secondary archive",
);
assert.match(
  scriptPlayer,
  /Previous practices[\s\S]*?archivedScripts\[0\]\.savedScript\.name[\s\S]*?\+ \$\{archivedScripts\.length - 1\} more/,
  "the collapsed player practice archive identifies the next available practice by name instead of making older scripts appear missing",
);
assert.match(
  scriptPlayer,
  /data-action="openPlayerCurrentScriptPresentation" data-arg="\$\{scriptId\}"[\s\S]*?Open Swipe View/,
  "the featured player practice opens directly into Swipe View instead of the coach Script workbench",
);
assert.match(
  presentation,
  /const shouldReturnPlayerToPractice =[\s\S]*?showPlayerPracticeLanding\(\)/,
  "closing Swipe View returns a player to the dedicated Practice route",
);
assert.match(
  presentation,
  /function getPlayPresentationSourceLabel\(item\)[\s\S]*?document\.getElementById\("scriptName"\)[\s\S]*?return `\$\{scriptName\} · \$\{period\}`;[\s\S]*?sourceLabel\.textContent = getPlayPresentationSourceLabel\(item\)/,
  "Swipe View keeps the published practice-script name in its pinned header rather than showing only a period",
);
assert.match(
  presentation,
  /function getPlayPresentationHeaderTitle\(item\)[\s\S]*?playPresentationState\.source === "script"[\s\S]*?getScriptPlaySummaryText\(item\?\.play\)/,
  "the player Swipe header uses the script call summary so tags, shifts, motions, and script-specific call text are preserved",
);
assert.match(
  presentation,
  /class="pp-player-navigation"[\s\S]*?Play \$\{playNumber\} of \$\{playCount\}[\s\S]*?data-action="movePlayPresentation"[\s\S]*?data-action="closePlayPresentation"[\s\S]*?Return to Practice/,
  "player Swipe View provides visible practice progress, bounded navigation, and the canonical safe return action",
);
assert.match(
  playbookRender,
  /function _renderPlaybookCard\(item, view\)[\s\S]*?const cardTitleCall = typeof getFullCall === "function"[\s\S]*?getFullCall\(play, \{ showEmoji: false, showLineCall: false \}\)[\s\S]*?pb-card-play--study/,
  "player Playbook cards preserve the full call—including tags and motion—before opening Swipe View",
);
assert.match(
  playbookRender,
  /data-action="openPlaybookPresentation"[\s\S]*?Swipe View/,
  "the primary player Playbook action is labeled as the destination players actually enter",
);
assert.match(
  scriptPlayer,
  /const releaseConfirmed = publishResult !== false[\s\S]*?if \(releaseConfirmed && typeof notifyPlayersOfTeamUpdate === "function"\)/,
  "player notifications are emitted only after a release is confirmed rather than merely queued",
);
assert.match(
  scriptPlayer,
  /if \(publishResult === false && publishJobKey && typeof window\.failWorkspaceSyncJob === "function"\)[\s\S]*?retry: \(\) => recordPlayerPublishStatus\(kind, details, opts\)/,
  "a player publish receipt becomes a retryable error instead of spinning forever when Cloudflare does not confirm it",
);
assert.doesNotMatch(
  scriptPlayer,
  /recordPublishActivity\(/,
  "a player publish request does not create a premature local success receipt before the canonical commit",
);
assert.match(
  notifications,
  /function _refreshNotificationRelease[\s\S]*?refreshPlayerRelease\(\{ force: false, navigate: false \}\)[\s\S]*?async function _openNotificationPractice[\s\S]*?await _refreshNotificationRelease\(\)[\s\S]*?release\.status === "waiting"[\s\S]*?presentPublishedPlayerScript\(scriptId\)/,
  "opening a player practice notification refreshes the release before resolving its script",
);
assert.match(
  notifications,
  /function _syncNotifDrawerRoleLabels\(\)[\s\S]*?\[\["inbox", "Questions", "questions"\], \["conversation", "Quiz", "quiz"\], \["practice", "Practice", "practice"\]\]/,
  "the player notification drawer replaces staff-only filters with Questions, Quiz, and Practice",
);
assert.match(
  notifications,
  /function _notifDestination\(item\)[\s\S]*?return "Open practice";[\s\S]*?return "Open quiz";[\s\S]*?return "Open question";/,
  "each player notification tells the player whether it opens a practice, quiz, or exact question thread",
);
assert.match(
  notifications,
  /const params = new URLSearchParams\(\{ limit, offset: 0, filter \}\)[\s\S]*?_notifItems\.map\(_notifItemHtml\)/,
  "player notifications filter at the server and retain the server priority order",
);
assert.match(
  notifications,
  /if \(kind === "quizzes"\) \{[\s\S]*?type: "new_quiz",[\s\S]*?deepLink: "quiz",/,
  "a published quiz notification routes directly to the player Quiz center instead of generic Home",
);
assert.match(
  playerPortal,
  /const postId = q\.postId \|\| q\.id[\s\S]*?encodeURIComponent\(q\.playId \|\| ""\)[\s\S]*?encodeURIComponent\(q\.coachReplyId \|\| postId\)[\s\S]*?function pportOpenDiscussion\(arg\)[\s\S]*?openDiscussionForPlayId\(playId, action === "reply" \? \{ postId, replyTo: postId \} : \{ postId \}\)/,
  "My Questions preserves the exact coach reply or question and can open a direct reply to the question",
);
assert.match(
  storage,
  /set\(key, value, options = \{\}\)[\s\S]*?options\?\.skipCloudAutoPush !== true[\s\S]*?queueCloudAutoPush\(key, "set"\)/,
  "storage supports persisting device-only preferences without queueing a team publish",
);
assert.match(
  appNavigation,
  /GAME_WEEK, gw, \{ skipCloudAutoPush: true \}/,
  "switching tabs does not publish the shared game-week workspace merely to remember a local tab",
);
assert.match(
  dashboardRender,
  /function _dashRenderPlayerRefreshAction\(featuredScript, loadedScript\)[\s\S]*?Release \$\{releaseRevision\.slice\(0, 12\)\}[\s\S]*?Practice is current[\s\S]*?data-action="refreshPlayerTeamApp"/,
  "the player Home shows a confirmed release revision, script count, and deliberate update check—not only errors",
);
assert.match(
  dashboardRender,
  /const waitingForPractice = state\.result\?\.data\?\.status === "waiting";[\s\S]*?if \(!busy && !needsRetry && !waitingForPractice\) return "";/,
  "a healthy player refresh does not add a redundant full-width Home card, while loading and recovery states remain actionable",
);
assert.match(
  presentation,
  /scriptId: playPresentationState\.source === "script"[\s\S]*?loadPublishedPlayerScript\(String\(snapshot\.scriptId\), \{ skipToast: true \}\)/,
  "a suspended Swipe View carries its stable script ID and rebuilds it only from the fresh player release",
);
assert.match(
  presentation,
  /document\.addEventListener\("visibilitychange", \(\) => \{[\s\S]*?document\.visibilityState === "hidden"\) capturePlayPresentationResume\(\);[\s\S]*?document\.visibilityState === "visible"\) restorePlayPresentationAfterMobileWake\(\);[\s\S]*?window\.addEventListener\("pagehide"[\s\S]*?window\.addEventListener\("pageshow"/,
  "Swipe View captures its exact resume route on mobile backgrounding and restores it on BFCache wake",
);
assert.match(
  presentation,
  /async function restorePlayPresentationAfterMobileWake\(\)[\s\S]*?await refreshPlayerRelease\(\{ force: true, navigate: false \}\)[\s\S]*?return restorePlayPresentationResume\(\);/,
  "mobile resume refreshes the authorized player release before rebuilding Swipe View",
);
assert.match(
  presentation,
  /function closePlayPresentation\(opts = \{\}\) \{[\s\S]*?clearPlayPresentationResume\(\);/,
  "a deliberate Swipe View close clears the recovery route so it cannot reopen later",
);
assert.match(
  workspaceSync,
  /function completePlayerPublishJobs\(opts = \{\}\)/,
  "the shared sync queue can resolve all player publish receipts after one merged commit",
);

console.log("script player publish contract: persisted release handoff and player freshness checks passed");
