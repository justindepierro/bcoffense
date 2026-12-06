import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { getActiveCoachIds } from "../functions/_lib/d1-threads.js";
import { onRequest as getThread } from "../functions/api/threads/[playId].js";
import { onRequest as getReplies } from "../functions/api/threads/[playId]/replies.js";

const migrations = new URL("../migrations/", import.meta.url);

test("a focused thread request opens an approved post independently of regular pagination", async () => {
  const sqlite = new DatabaseSync(":memory:");
  try {
    for (const name of (await readdir(migrations)).filter((name) => name.endsWith(".sql")).sort()) {
      sqlite.exec(await readFile(new URL(name, migrations), "utf8"));
    }
    sqlite.exec(`
      INSERT INTO teams (id, name) VALUES ('team-a', 'A'), ('team-b', 'B');
      INSERT INTO users (id, email, display_name, role, team_id) VALUES
        ('player', 'player@example.test', 'Player', 'player', 'team-a'),
        ('teammate', 'teammate@example.test', 'Teammate', 'player', 'team-a'),
        ('other-player', 'other@example.test', 'Other', 'player', 'team-b');
      INSERT INTO play_threads (id, team_id, play_id) VALUES
        ('thread-a', 'team-a', 'play-a'), ('second-thread-a', 'team-a', 'play-b'),
        ('thread-b', 'team-b', 'play-a');
    `);
    const insert = sqlite.prepare(`
      INSERT INTO discussion_posts (id, thread_id, author_id, post_type, body, parent_post_id,
        root_post_id, depth, moderation_status, created_at, updated_at, deleted_at)
      VALUES (?, ?, ?, 'comment', ?, ?, ?, ?, ?, 100, 100, ?)
    `);
    function addPost(id, options = {}) {
      const { thread = "thread-a", author = "teammate", parent = null,
        root = parent, depth = parent ? 1 : 0, status = "approved", deleted = null } = options;
      insert.run(id, thread, author, id, parent, root, depth, status, deleted);
    }
    for (let index = 1; index <= 26; index++) addPost(`post-${String(index).padStart(2, "0")}`);
    for (let index = 1; index <= 5; index++) addPost(`reply-${index}`, { parent: "post-26" });
    addPost("reply-z-nested", { parent: "reply-5", root: "post-26", depth: 2 });
    addPost("held", { parent: "post-26", status: "pending_review" });
    addPost("held-child", { parent: "held", root: "post-26", depth: 2 });
    addPost("held-grandchild", { parent: "held-child", root: "post-26", depth: 2 });
    addPost("deleted", { parent: "post-26", deleted: 101 });
    addPost("other-play", { thread: "second-thread-a" });
    addPost("other-team", { thread: "thread-b", author: "other-player" });
    const ownHeld = crypto.randomUUID();
    const ownRemoved = crypto.randomUUID();
    const otherHeld = crypto.randomUUID();
    addPost(ownHeld, { author: "player", status: "pending_review" });
    addPost(ownRemoved, { author: "player", deleted: 101 });
    addPost(otherHeld, { status: "pending_review" });
    sqlite.exec("UPDATE users SET updated_at = 100; UPDATE play_threads SET updated_at = 100");

    const queries = [];
    let unblockDispatch;
    const dispatchGate = new Promise((resolve) => { unblockDispatch = resolve; });
    const env = {
      AUTH_SESSION_SECRET: "local-discussion-focus-test-signing-key",
      DB: {
        prepare(sql) {
          queries.push(sql);
          const statement = sqlite.prepare(sql);
          return { bind: (...bindings) => {
            const run = () => ({ meta: { changes: Number(statement.run(...bindings).changes) } });
            return {
              first: async () => statement.get(...bindings) ?? null,
              all: async () => {
                if (sql.includes("SELECT event_key FROM discussion_notification_events")) await dispatchGate;
                return { results: statement.all(...bindings) };
              },
              run,
            };
          } };
        },
        async batch(statements) {
          sqlite.exec("BEGIN");
          try {
            const results = statements.map((statement) => statement.run());
            sqlite.exec("COMMIT");
            return results;
          } catch (error) {
            sqlite.exec("ROLLBACK");
            throw error;
          }
        },
      },
    };
    const cookie = await createSessionCookie({ username: "player@example.test", role: "player", d1: true, d1_user_id: "player" }, env);
    for (const [actor, team] of [["teammate", "team-a"], ["player", "team-b"], ["player", ""]]) {
      const request = new Request("https://bcoffense.example.test/api/threads/play-a", {
        method: "POST",
        headers: {
          Cookie: cookie.split(";")[0],
          "Content-Type": "application/json",
          "X-BC-Expected-Actor": actor,
          "X-BC-Expected-Team": team,
        },
        body: JSON.stringify({ body: "Queued for my original account." }),
      });
      const rejected = await getThread({ request, env, params: { playId: "play-a" } });
      assert.equal(rejected.status, 409);
      assert.equal((await rejected.json()).code, "discussion_account_changed");
    }
    async function read(url, endpoint = getThread, headers = {}) {
      const request = new Request(`https://bcoffense.example.test/api/threads/play-a${url}`, {
        headers: { Cookie: cookie.split(";")[0], ...headers },
      });
      const response = await endpoint({ request, env, params: { playId: "play-a" } });
      assert.equal(response.status, 200);
      return { headers: response.headers, data: await response.json() };
    }

    const first = await read("");
    assert.equal(first.data.hasMore, true);
    assert.equal(first.data.posts.length, 25);
    assert.equal(first.data.posts[0].id, "post-02");
    assert.equal(first.data.posts.at(-1).id, "post-26");
    assert.equal(first.data.beforeCursor, "post-02");
    const earlier = await read(`?before=${first.data.beforeCursor}`);
    assert.deepEqual(earlier.data.posts.map((post) => post.id), ["post-01"]);
    assert.equal(earlier.data.beforeCursor, null);
    assert.equal(earlier.data.hasMore, false);
    assert.deepEqual((await read("?before=other-team")).data.posts, []);

    queries.length = 0;
    const conditional = await getThread({
      request: new Request("https://bcoffense.example.test/api/threads/play-a", {
        headers: { Cookie: cookie.split(";")[0], "If-None-Match": first.headers.get("ETag") },
      }), env, params: { playId: "play-a" },
    });
    assert.equal(conditional.status, 304);
    assert.ok(queries.every((query) => !query.includes("JOIN users u ON u.id = p.author_id") || query.includes("SUM(p.deleted_at")),
      "unchanged conditional GET does not hydrate page posts");
    const ownStates = await read(`?own=${ownHeld}&own=${ownRemoved}&own=${otherHeld}`);
    assert.deepEqual(ownStates.data.ownPostStates.sort((a, b) => a.id.localeCompare(b.id)), [
      { id: ownHeld, moderationStatus: "pending_review" },
      { id: ownRemoved, moderationStatus: "removed" },
    ].sort((a, b) => a.id.localeCompare(b.id)));
    assert.ok(ownStates.data.posts.every((post) => ![ownHeld, ownRemoved, otherHeld].includes(post.id)));

    const second = await read("?cursor=post-25");
    assert.deepEqual(second.data.posts.map((post) => post.id), ["post-26"]);
    const initialReplies = second.data.posts[0].replies.map((post) => post.id);
    assert.equal(initialReplies.length, 3);
    assert.ok(!initialReplies.includes("reply-z-nested"));
    const expanded = await read(`/replies?parentId=post-26&cursor=${initialReplies.at(-1)}`, getReplies);
    const expandedReplies = expanded.data.replies.map((post) => post.id);
    assert.equal(expandedReplies.at(-1), "reply-z-nested");
    assert.ok(expandedReplies.every((id) => !initialReplies.includes(id)));
    assert.ok(expandedReplies.every((id) => !id.startsWith("held")), "expanded replies preserve moderation across the full ancestry");

    const focused = await read("?post=reply-z-nested", getThread, { "If-None-Match": first.headers.get("ETag") });
    assert.equal(focused.headers.get("Cache-Control"), "private, no-store");
    assert.equal(focused.data.hasMore, false);
    assert.deepEqual(focused.data.posts.map((post) => post.id), ["post-26"]);
    assert.deepEqual(focused.data.posts[0].replies.map((post) => post.id), ["reply-5", "reply-z-nested"]);
    assert.equal((await read("?post=post-26")).data.posts[0].id, "post-26");
    for (const hidden of ["missing", "held", "held-child", "held-grandchild", "deleted", "other-play", "other-team"]) {
      assert.deepEqual((await read(`?post=${hidden}`)).data.posts, [], hidden);
    }

    const sentId = crypto.randomUUID();
    const dispatchWork = [];
    const sent = await getThread({
      request: new Request("https://bcoffense.example.test/api/threads/play-a", {
        method: "POST", headers: { Cookie: cookie.split(";")[0], "Content-Type": "application/json" },
        body: JSON.stringify({ body: "What is the timing on this play?", client_post_id: sentId }),
      }), env, params: { playId: "play-a" }, waitUntil(work) { dispatchWork.push(work); },
    });
    assert.equal(sent.status, 200);
    assert.equal((await sent.json()).post.id, sentId);
    assert.equal(dispatchWork.length, 1);
    const marker = sqlite.prepare("SELECT processed_at FROM discussion_notification_events WHERE post_id = ?");
    assert.equal(marker.get(sentId).processed_at, null, "the sender gets its receipt while fan-out is paused");
    unblockDispatch();
    await Promise.all(dispatchWork);
    assert.equal(typeof marker.get(sentId).processed_at, "number");

    const previousMessage = crypto.randomUUID();
    const removedMessage = crypto.randomUUID();
    const differentAuthor = crypto.randomUUID();
    const differentTeam = crypto.randomUUID();
    addPost(previousMessage, { author: "player" });
    addPost(removedMessage, { author: "player", deleted: 101 });
    addPost(differentAuthor);
    addPost(differentTeam, { thread: "thread-b", author: "player" });
    sqlite.prepare("UPDATE users SET muted_until = ? WHERE id = 'player'").run(Math.floor(Date.now() / 1000) + 900);
    sqlite.exec("UPDATE play_threads SET locked = 1 WHERE team_id = 'team-a'");

    async function retry(id, playId = "play-a") {
      const request = new Request(`https://bcoffense.example.test/api/threads/${playId}`, {
        method: "POST",
        headers: { Cookie: cookie.split(";")[0], "Content-Type": "application/json",
          "X-BC-Expected-Actor": "player", "X-BC-Expected-Team": "team-a" },
        body: JSON.stringify({ body: "Retry from a lost response.", client_post_id: id }),
      });
      const response = await getThread({ request, env, params: { playId } });
      return { status: response.status, data: await response.json() };
    }
    const confirmed = await retry(previousMessage);
    assert.equal(confirmed.status, 200);
    assert.equal(confirmed.data.idempotent, true);
    assert.equal(confirmed.data.post.id, previousMessage);
    assert.equal(confirmed.data.post.body, previousMessage);
    const removed = await retry(removedMessage);
    assert.equal(removed.data.post.moderationStatus, "removed");
    assert.equal(removed.data.post.body, "");
    assert.equal((await retry(crypto.randomUUID())).data.muted, true);
    sqlite.exec("UPDATE users SET muted_until = NULL WHERE id = 'player'");
    for (const [id, playId] of [[previousMessage, "play-b"], [differentAuthor], [differentTeam], [crypto.randomUUID()]]) {
      const rejected = await retry(id, playId);
      assert.equal(rejected.status, 403);
      assert.equal(rejected.data.error, "This thread is locked.");
      assert.equal(rejected.data.post, undefined);
    }

    sqlite.exec(`INSERT INTO users (id, email, display_name, role, team_id, status) VALUES
      ('admin', 'admin@example.test', 'Admin', 'admin', 'team-a', 'active'),
      ('legacy', 'coach@bcoffense.internal', 'Coach', 'coach', 'team-a', 'active'),
      ('moderator', 'moderator@example.test', 'Moderator', 'coach', 'team-a', 'active'),
      ('reader', 'reader@example.test', 'Reader', 'coach', 'team-a', 'active'),
      ('assistant', 'assistant@example.test', 'Assistant', 'assistant_coach', 'team-a', 'active'),
      ('former', 'former@example.test', 'Former', 'admin', 'team-b', 'active'),
      ('disabled', 'disabled@example.test', 'Disabled', 'admin', 'team-a', 'disabled');
      INSERT INTO staff_access (user_id, team_id, permissions_json) VALUES
      ('moderator', 'team-a', '["feature:comments","feature:edit_workspace"]'),
      ('reader', 'team-a', '["feature:comments"]');`);
    for (const id of ["admin", "legacy", "moderator", "reader", "assistant", "former", "disabled"]) {
      addPost(`staff-${id}`, { author: id });
    }
    assert.deepEqual((await getActiveCoachIds(env.DB, "team-a", { legacyStaffEnabled: true })).sort(), ["admin", "legacy", "moderator"]);
    assert.deepEqual((await getActiveCoachIds(env.DB, "team-a", { legacyStaffEnabled: false })).sort(), ["admin", "moderator"]);
  } finally {
    sqlite.close();
  }
});
