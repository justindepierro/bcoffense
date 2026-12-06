import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSessionCookie } from "../functions/_lib/auth.js";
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

    const env = {
      AUTH_SESSION_SECRET: "local-discussion-focus-test-signing-key",
      DB: {
        prepare(sql) {
          const statement = sqlite.prepare(sql);
          return { bind: (...bindings) => ({
            first: async () => statement.get(...bindings) ?? null,
            all: async () => ({ results: statement.all(...bindings) }),
          }) };
        },
      },
    };
    const cookie = await createSessionCookie({ username: "player@example.test", role: "player", d1: true, d1_user_id: "player" }, env);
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
    const second = await read("?cursor=post-25");
    assert.deepEqual(second.data.posts.map((post) => post.id), ["post-26"]);
    const initialReplies = second.data.posts[0].replies.map((post) => post.id);
    assert.equal(initialReplies.length, 3);
    assert.ok(!initialReplies.includes("reply-z-nested"));
    const expanded = await read(`/replies?parentId=post-26&cursor=${initialReplies.at(-1)}`, getReplies);
    const expandedReplies = expanded.data.replies.map((post) => post.id);
    assert.equal(expandedReplies.at(-1), "reply-z-nested");
    assert.ok(expandedReplies.every((id) => !initialReplies.includes(id)));

    const focused = await read("?post=reply-z-nested", getThread, { "If-None-Match": first.headers.get("ETag") });
    assert.equal(focused.headers.get("Cache-Control"), "private, no-store");
    assert.equal(focused.data.hasMore, false);
    assert.deepEqual(focused.data.posts.map((post) => post.id), ["post-26"]);
    assert.deepEqual(focused.data.posts[0].replies.map((post) => post.id), ["reply-5", "reply-z-nested"]);
    assert.equal((await read("?post=post-26")).data.posts[0].id, "post-26");
    for (const hidden of ["missing", "held", "held-child", "held-grandchild", "deleted", "other-play", "other-team"]) {
      assert.deepEqual((await read(`?post=${hidden}`)).data.posts, [], hidden);
    }
  } finally {
    sqlite.close();
  }
});
