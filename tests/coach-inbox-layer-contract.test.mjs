/**
 * Coach Inbox iPad layer contract.
 *
 * The existing Player Inbox remains the coach's triage surface, but it must
 * behave like a managed blocking dialog rather than a free-floating drawer.
 */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { canRespondInCoachInbox } from "../functions/_lib/staff-access.js";
import { onRequestGet, onRequestPatch } from "../functions/api/questions/index.js";

const read = (relativePath) => readFile(new URL(`../${relativePath}`, import.meta.url), "utf8");
const [markup, inbox, events, css, inventory] = await Promise.all([
  read("index.html"),
  read("js/dashboard-questions.js"),
  read("js/app-events.js"),
  read("css/dashboard.css"),
  read("tests/ui-surface-inventory-contract.test.mjs"),
]);

assert.match(
  markup,
  /id="qInboxOverlay"[\s\S]*?aria-hidden="true" inert hidden/,
  "the reusable Inbox is inert while closed",
);
assert.match(
  events,
  /"openQuestionInbox"/,
  "Inbox triggers pass their real element through delegated action routing",
);
assert.match(
  inbox,
  /function openQuestionInbox\(state, trigger\) \{[\s\S]*?overlay\.removeAttribute\("inert"\);[\s\S]*?openLayer\(overlay, \{[\s\S]*?id: "qInboxOverlay",[\s\S]*?blocking: true,[\s\S]*?safeArea: true,[\s\S]*?scrollElement: bodyEl \|\| overlay,[\s\S]*?fitVisualViewport: true,[\s\S]*?initialFocus: closeButton \|\| overlay,[\s\S]*?onEscape: \(\) => closeQuestionInbox\(\),[\s\S]*?returnFocus: trigger instanceof HTMLElement \? trigger : undefined,/,
  "opening Inbox declares its exact blocking, focus, Escape, and scroll lifecycle",
);
assert.match(
  inbox,
  /function closeQuestionInbox\(options = \{\}\) \{[\s\S]*?closeLayer\("qInboxOverlay", \{ returnFocus: options\.returnFocus !== false \}\);[\s\S]*?overlay\.setAttribute\("inert", ""\);[\s\S]*?overlay\.hidden = true/,
  "closing Inbox releases the layer before it becomes inert and restores its trigger by default",
);
assert.match(
  inbox,
  /function qInboxOpenPlay\(arg\) \{[\s\S]*?closeQuestionInbox\(\{ returnFocus: false \}\)/,
  "opening a discussion from Inbox does not bounce focus back to the dismissed triage trigger",
);
assert.match(
  css,
  /\.q-inbox-overlay\.app-layer-active \{[^}]*height: var\(--app-layer-viewport-height, var\(--app-visual-viewport-height\)\);[^}]*overflow: hidden;/,
  "the active Inbox follows the visual viewport without becoming a second scroller",
);
assert.match(
  css,
  /\.q-inbox-overlay\.app-layer-active \.q-inbox-panel \{[\s\S]*?max-height: var\(--app-layer-usable-height\);[\s\S]*?overflow: hidden;/,
  "the drawer panel fits the safe usable height",
);
assert.match(
  css,
  /body\.shell-tablet\.is-mobile-screen\.is-staff-mobile-shell \.q-inbox-select \{[\s\S]*?min-height: var\(--tap-min\);[\s\S]*?height: var\(--tap-min\);/,
  "staff iPad triage filters retain 44px targets",
);
assert.match(
  inventory,
  /qInboxOverlay: \{ owner: "index\.html", pattern: "blocking-layer", scrollOwner: "layer" \}/,
  "surface inventory remains explicit about Inbox layer ownership",
);

console.log("coach inbox layer contract: managed iPad triage surface passed");

const sqlite = new DatabaseSync(":memory:");
const migrations = await readdir(new URL("../migrations", import.meta.url));
for (const name of migrations.filter((name) => /^\d{4}_.+\.sql$/.test(name)).sort()) {
  sqlite.exec(await read(`migrations/${name}`));
}
sqlite.exec(`
  INSERT INTO teams (id, name) VALUES ('a', 'Team A'), ('b', 'Team B');
  INSERT INTO users (id, email, display_name, role, team_id, status) VALUES
    ('coach', 'coach@example.test', 'Coach', 'coach', 'a', 'active'),
    ('reviewer', 'reviewer@example.test', 'Reviewer', 'coach', 'a', 'active'),
    ('questions-only', 'questions-only@example.test', 'Questions only', 'coach', 'a', 'active'),
    ('no-inbox', 'no-inbox@example.test', 'Other coach', 'coach', 'a', 'active'),
    ('assistant', 'assistant@example.test', 'Assistant', 'assistant_coach', 'a', 'active'),
    ('moved-coach', 'moved-coach@example.test', 'Moved coach', 'coach', 'b', 'active'),
    ('player-a', 'player-a@example.test', 'Player A', 'player', 'a', 'active'),
    ('player-b', 'player-b@example.test', 'Player B', 'player', 'b', 'active'),
    ('disabled', 'disabled@example.test', 'Disabled', 'player', 'a', 'disabled');
  INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES
    ('coach', 'a', '["feature:comments","feature:questions"]'),
    ('reviewer', 'a', '["feature:comments","feature:questions"]'),
    ('questions-only', 'a', '["feature:questions"]'),
    ('no-inbox', 'a', '["feature:comments"]');
  INSERT INTO play_threads (id, team_id, play_id, play_signature) VALUES
    ('play-a', 'a', '11::Trips::Power', 'Trips Power'),
    ('play-b', 'b', '11::Trips::Power', 'Trips Power');
  INSERT INTO discussion_posts (id, thread_id, author_id, post_type, body, question_state, moderation_status, created_at)
  VALUES
    ('question', 'play-a', 'player-a', 'question', 'What is my landmark?', 'open', 'approved', 102),
    ('comment', 'play-a', 'player-a', 'comment', 'My old comment', NULL, 'approved', 101),
    ('answered', 'play-a', 'player-a', 'question', 'Where do I line up?', 'answered', 'approved', 100),
    ('legacy-answered', 'play-a', 'player-a', 'question', 'What is the split?', 'answered', 'approved', 99),
    ('held', 'play-a', 'player-a', 'comment', 'Held', NULL, 'pending_review', 110),
    ('moved', 'play-a', 'player-b', 'comment', 'Transferred', NULL, 'approved', 110),
    ('disabled-comment', 'play-a', 'disabled', 'comment', 'Inactive', NULL, 'approved', 110),
    ('other-team', 'play-b', 'player-b', 'comment', 'Another team', NULL, 'approved', 110);
  INSERT INTO discussion_posts (id, thread_id, author_id, post_type, body, parent_post_id, root_post_id, depth, moderation_status)
  VALUES ('coach-reply', 'play-a', 'coach', 'comment', 'Inside of the numbers', 'answered', 'answered', 1, 'approved'),
         ('held-coach-reply', 'play-a', 'coach', 'comment', 'Held', 'legacy-answered', 'legacy-answered', 1, 'pending_review'),
         ('clarify', 'play-a', 'assistant', 'coach_clarification', 'Which look did you see?', 'question', 'question', 1, 'approved');
  INSERT INTO discussion_posts (id, thread_id, author_id, post_type, body, parent_post_id, root_post_id, depth, moderation_status, created_at, deleted_at)
  VALUES ('blocked-preview', 'play-a', 'coach', 'comment', 'Blocked', 'question', 'question', 1, 'blocked', 2200000000, NULL),
         ('deleted-preview', 'play-a', 'coach', 'comment', 'Deleted', 'question', 'question', 1, 'approved', 2200000000, 2200000010),
         ('moved-preview', 'play-a', 'moved-coach', 'comment', 'Moved', 'question', 'question', 1, 'approved', 2200000000, NULL);
  INSERT INTO notifications (id, user_id, type, title, read_at)
  VALUES ('comment-alert', 'coach', 'player_comment', 'New comment', NULL);
`);

const env = {
  AUTH_SESSION_SECRET: "coach-inbox-test-session-secret",
  DB: {
    prepare(query) {
      const stmt = sqlite.prepare(query);
      return { bind: (...args) => ({ first: async () => stmt.get(...args), all: async () => ({ results: stmt.all(...args) }) }) };
    },
  },
};

async function inboxRequest(handler, user, { postId, filter = "needs_response", params = {} } = {}) {
  const role = user === "assistant" ? "assistant_coach" : user.startsWith("player") ? "player" : "coach";
  const cookie = await createSessionCookie({ username: `${user}@example.test`, d1: true, d1_user_id: user, role }, env);
  const search = new URLSearchParams({ type: "all", state: filter, ...params });
  const request = new Request(`https://example.test/api/questions?${search}`, {
    method: postId ? "PATCH" : "GET",
    headers: { Cookie: cookie.split(";")[0], "Content-Type": "application/json" },
    body: postId ? JSON.stringify({ postId }) : undefined,
  });
  return handler({ request, env });
}

const initialInbox = await (await inboxRequest(onRequestGet, "coach")).json();
assert.deepEqual(initialInbox.questions.map(({ id }) => id), ["question", "comment", "legacy-answered"]);
assert.equal(initialInbox.questions.find(({ id }) => id === "legacy-answered").state, "open");
assert.equal(initialInbox.questions.find(({ id }) => id === "legacy-answered").latestReply, null);
assert.deepEqual(initialInbox.questions[0].latestReply, {
  id: "clarify", body: "Which look did you see?", postType: "coach_clarification", authorName: "Assistant",
}, "latest staff reply can be read from the server while held/deleted/out-of-team previews stay private");
assert.equal(initialInbox.summary.needsResponse, 3);
assert.equal(initialInbox.summary.unreviewedComments, 1);
assert.equal((await inboxRequest(onRequestGet, "assistant")).status, 200);
assert.equal((await inboxRequest(onRequestGet, "no-inbox")).status, 403);
const limitedInbox = await (await inboxRequest(onRequestGet, "questions-only")).json();
assert.deepEqual(limitedInbox.questions.map(({ id }) => id), ["question", "legacy-answered"]);
assert.ok(limitedInbox.questions.every(({ latestReply }) => latestReply === null));
assert.equal(limitedInbox.summary.unreviewedComments, 0);
assert.equal((await inboxRequest(onRequestPatch, "questions-only", { postId: "comment" })).status, 403);
assert.equal((await inboxRequest(onRequestPatch, "player-a", { postId: "comment" })).status, 403);
assert.equal(canRespondInCoachInbox({ role: "coach", managedCoach: true, permissions: ["feature:questions"] }), false);
for (const postId of ["held", "question", "moved", "disabled-comment", "other-team"]) {
  assert.equal((await inboxRequest(onRequestPatch, "reviewer", { postId })).status, 404);
}

const review = await (await inboxRequest(onRequestPatch, "reviewer", { postId: "comment" })).json();
assert.equal(review.ok, true);
assert.equal((await (await inboxRequest(onRequestPatch, "coach", { postId: "comment" })).json()).reviewedAt, review.reviewedAt);
assert.equal(sqlite.prepare("SELECT reviewed_by FROM discussion_comment_reviews WHERE post_id = 'comment'").get().reviewed_by, "reviewer");
assert.equal(sqlite.prepare("SELECT read_at FROM notifications WHERE id = 'comment-alert'").get().read_at, null);

const pending = await (await inboxRequest(onRequestGet, "coach")).json();
assert.deepEqual(pending.questions.map(({ id }) => id), ["question", "legacy-answered"]);
assert.equal(pending.summary.needsResponse, 2);
const all = await (await inboxRequest(onRequestGet, "coach", { filter: "all" })).json();
assert.deepEqual(all.questions.map(({ id }) => id), ["question", "comment", "answered", "legacy-answered"]);
assert.equal(all.questions.find(({ id }) => id === "comment").reviewedAt, review.reviewedAt);
assert.equal(all.questions.find(({ id }) => id === "answered").latestReply.body, "Inside of the numbers");

for (const [sort, first, second] of [["newest", "question", "comment"], ["oldest", "legacy-answered", "answered"],
  ["same_question", "question", "comment"]]) {
  const firstPage = await (await inboxRequest(onRequestGet, "coach", { filter: "all", params: { sort, limit: 1 } })).json();
  assert.equal(firstPage.questions[0].id, first);
  sqlite.prepare("UPDATE discussion_posts SET deleted_at = 123 WHERE id = ?").run(first);
  const secondPage = await (await inboxRequest(onRequestGet, "coach", {
    filter: "all", params: { sort, limit: 1, cursor: firstPage.nextCursor },
  })).json();
  assert.equal(secondPage.questions[0].id, second, `${sort} cursor continues even if the anchor was removed`);
  sqlite.prepare("UPDATE discussion_posts SET deleted_at = NULL WHERE id = ?").run(first);
}
assert.equal((await inboxRequest(onRequestGet, "coach", { params: { cursor: "corrupt" } })).status, 400);
sqlite.close();
