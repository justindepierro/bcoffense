import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

let passed = 0;
let failed = 0;
function assert(condition, label) {
  if (condition) { passed += 1; console.log(`  ✅ ${label}`); }
  else { failed += 1; console.error(`  ❌ ${label}`); }
}
async function source(relativePath) {
  return readFile(fileURLToPath(new URL(relativePath, import.meta.url)), "utf8");
}

console.log("\n▸ Private quiz homework contract");
const [migration, migrationQuestionConfig, migrationLifecycle, migrationOutbox, helper, route, client, quizFoundation, quizRuntime, notifications, playersAdmin, storage, workspaceRoute, index, sw, featureLoader] = await Promise.all([
  source("../migrations/0020_quiz_assignments.sql"),
  source("../migrations/0021_quiz_assignment_question_config.sql"),
  source("../migrations/0022_quiz_assignment_delivery_lifecycle.sql"),
  source("../migrations/0030_notification_outbox.sql"),
  source("../functions/_lib/d1-quiz-assignments.js"),
  source("../functions/api/quiz-assignments/index.js"),
  source("../js/script-quiz-assignments.js"),
  source("../js/script-quiz-foundation.js"),
  source("../js/script-quiz.js"),
  source("../js/app-notifications.js"),
  source("../js/players-admin.js"),
  source("../js/storage.js"),
  source("../functions/workspace/revision.js"),
  source("../index.html"),
  source("../sw.js"),
  source("../js/feature-loader.js"),
]);
const quiz = `${quizFoundation}\n${quizRuntime}`;
const quizProjection = vm.runInNewContext(
  `${helper.slice(helper.indexOf("const PLAY_FIELDS"), helper.indexOf("function cleanInt"))}
   ${helper.slice(helper.indexOf("function safePlay"), helper.indexOf("function safeItems"))}
   safePlay`,
);
const isolatedQuizPlay = quizProjection({ id: "fresh", play: "Power", seasonMediaIsolated: true });
assert(isolatedQuizPlay.seasonMediaIsolated === true && !("mediaId" in isolatedQuizPlay),
  "quiz projection retains isolation without synthesizing a missing media ID");
assert(!("seasonMediaIsolated" in quizProjection({ id: "old", play: "Power", seasonMediaIsolated: "true" })),
  "quiz projection only accepts the boolean isolation marker");

assert(
  migration.includes("quiz_assignments") && migration.includes("quiz_assignment_recipients")
    && migration.includes("PRIMARY KEY (assignment_id, user_id)"),
  "migration makes recipient membership the private assignment boundary",
);
assert(
  helper.includes("a.team_id = ?") && helper.includes("r.user_id = ?")
    && helper.includes("a.status = 'published'") && helper.includes("db.batch(statements)"),
  "assignment reads and writes are team-scoped, recipient-scoped, and atomic",
);
assert(
  helper.includes("SELECT id, display_name, first_name, last_name, email, roster_player_id")
    && !helper.includes("last_name, primary_position, email"),
  "recipient lookup uses the deployed users schema while roster position stays workspace-owned",
);
assert(
  migrationQuestionConfig.includes("question_types_json") && migrationQuestionConfig.includes("custom_questions_json")
    && helper.includes("safeCustomQuestions") && helper.includes("safeQuestionTypes"),
  "assignment schema safely preserves coach-selected question types and authored multiple choice",
);
assert(
  migrationLifecycle.includes("quiz_assignment_delivery_events")
    && migrationLifecycle.includes("notification_count")
    && helper.includes("markQuizAssignmentOpened")
    && helper.includes("recordQuizAssignmentDelivery"),
  "assignment lifecycle records initial delivery, opens, attempts, completions, and reminders",
);
assert(
  route.includes("canManageQuizAssignments") && route.includes("record-attempt")
    && route.includes("record-open") && route.includes("body.action === \"resend\"")
    && route.includes("body.action === \"archive\"")
    && route.includes("body.action === \"save-draft\"") && route.includes("publishQuizAssignment")
    && route.includes("queueHomeworkDelivery")
    && route.includes("createNotificationOutboxDeliveries")
    && route.includes("enqueueNotificationOutboxDeliveries")
    && migrationOutbox.includes("notification_outbox_id")
    && !route.includes("sendPushToUser") && !route.includes("recordQuizAssignmentDelivery"),
  "coach delivery is permission-gated, durably queued/auditable, and supports drafts, resend, plus archive",
);
assert(
  client.includes("startPlayerQuizAssignment") && client.includes("recordQuizAssignmentAttempt")
    && client.includes("renderPlayerQuizHomeworkDashboard") && client.includes("openQuizAssignmentManager")
    && client.includes("openQuizAssignmentDetails") && client.includes("followUpQuizAssignment")
    && client.includes("openQuizAssignmentForSource") && client.includes("saveQuizAssignmentTemplate")
    && client.includes("saveQuizAssignmentDraft") && client.includes("editQuizAssignmentDraft")
    && client.includes("_restoreQuizAssignmentModalScrollTop")
    && client.includes("Saved practice script") && client.includes("Game Plan") && client.includes("Custom question"),
  "client includes coach creation, saveable drafts, scroll-stable editing, templates, and assignment management",
);
assert(
  client.includes("getQuizAssignmentSourceHealth")
    && client.includes("Question health") && client.includes("Use only ready question types")
    && helper.includes("Choose a question type or add a complete custom question."),
  "homework creation preflights each selected question type and rejects an empty question mix server-side",
);
assert(
  playersAdmin.includes("autoLinkExactPlayerAccounts")
    && playersAdmin.includes("getExactPlayerAccountRosterMatches")
    && storage.includes("QUIZ_ASSIGNMENT_TEMPLATES")
    && workspaceRoute.includes("quizAssignmentTemplates"),
  "roster linking has a conservative exact-name helper and templates sync as team workspace data",
);
assert(
  quiz.includes('"assignment"') && quiz.includes("_quizAssignmentId")
    && quiz.includes("recordQuizAssignmentAttempt") && quiz.includes("custom_multiple_choice"),
  "existing quiz engine preserves the assignment identity through result save",
);
assert(
  notifications.includes('deepLink.startsWith("quiz-assignment:")')
    && notifications.includes('quiz_homework: "books"'),
  "homework notification opens exactly the assigned quiz",
);
assert(
  !/script-quiz-assignments\.js\?v=\d+/.test(index)
    && !sw.includes("./js/script-quiz-assignments.js")
    && featureLoader.includes('"js/script-quiz-assignments.js"')
    && featureLoader.includes('"quiz-suite"'),
  "assignment client is deferred in the quiz-suite bundle, not the eager app shell",
);

if (failed) {
  console.error(`\n${failed} homework contract assertion${failed === 1 ? "" : "s"} failed.`);
  process.exitCode = 1;
} else {
  console.log(`\n${passed} homework contract assertions passed.`);
}
