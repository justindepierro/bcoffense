import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { createSessionCookie } from "../functions/_lib/auth.js";
import { onRequest } from "../functions/api/questions/mine.js";

const migrations = new URL("../migrations/", import.meta.url);

test("My Questions shows only the player's questions and approved replies in each branch", async () => {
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
        ('coach', 'coach@example.test', 'Coach', 'coach', 'team-a');
      INSERT INTO play_threads (id, team_id, play_id) VALUES
        ('thread-a', 'team-a', 'play-a'), ('thread-b', 'team-b', 'play-b');
    `);

    const seedPost = sqlite.prepare(`
      INSERT INTO discussion_posts (
        id, thread_id, author_id, post_type, body, question_state, parent_post_id,
        root_post_id, depth, moderation_status, created_at, updated_at, is_official, deleted_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const question = (id, { thread = "thread-a", author = "player", time = 100, status = "approved" } = {}) =>
      seedPost.run(id, thread, author, "question", id, "open", null, null, 0, status, time, time, 0, null);
    const reply = (id, root, { parent = root, author = "coach", depth = 1, status = "approved", time = 101, official = 0, deleted = null } = {}) =>
      seedPost.run(id, "thread-a", author, "comment", id, null, parent, root, depth, status, time, time, official, deleted);

    question("same-second");
    question("official");
    question("held-replies");
    question("queued-question", { status: "pending_review" });
    question("other-player", { author: "teammate" });
    question("previous-team", { thread: "thread-b" });
    reply("different-branch", "other-player");
    reply("same-second-approved", "same-second", { time: 100 });
    reply("deleted-reply", "same-second", { time: 99, deleted: 120 });
    reply("regular-reply", "official");
    reply("player-follow-up", "official", { author: "player" });
    reply("pinned-reply", "official", { parent: "player-follow-up", depth: 2, time: 102, official: 1 });
    reply("held-reply", "held-replies", { status: "pending_review" });
    reply("child-of-held-reply", "held-replies", { parent: "held-reply", depth: 2 });
    sqlite.exec(`
      UPDATE discussion_posts SET pinned_reply_id = 'pinned-reply' WHERE id = 'official';
      UPDATE discussion_posts SET question_state = 'answered' WHERE id IN ('same-second', 'held-replies');
    `);

    const env = {
      AUTH_SESSION_SECRET: "local-player-question-replies-test-signing-key",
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
    async function getQuestions(role, query = "") {
      const cookie = await createSessionCookie({ username: `${role}@example.test`, role, d1: true, d1_user_id: role }, env);
      const request = new Request(`https://bcoffense.example.test/api/questions/mine${query}`, {
        headers: { Cookie: cookie.split(";")[0] },
      });
      const response = await onRequest({ request, env });
      assert.equal(response.status, 200);
      return response.json();
    }

    const data = await getQuestions("player");
    const byId = Object.fromEntries(data.questions.map((item) => [item.postId, item]));
    assert.deepEqual(Object.keys(byId).sort(), ["held-replies", "official", "queued-question", "same-second"]);
    assert.equal(byId["same-second"].coachReply, "same-second-approved");
    assert.equal(byId["same-second"].coachName, "Coach");
    assert.equal(byId["same-second"].state, "answered");
    assert.equal(byId.official.coachReplyId, "pinned-reply");
    assert.equal(byId["held-replies"].coachReply, null);
    assert.equal(byId["held-replies"].state, "open");
    assert.equal(byId["queued-question"].moderationStatus, "pending_review");
    assert.equal(data.summary.answered, 1);
    assert.deepEqual((await getQuestions("player", "?state=answered")).questions.map((item) => item.postId), ["same-second"]);

    const page = await getQuestions("player", "?limit=2&offset=-2");
    assert.equal(page.questions.length, 2);
    assert.equal(page.hasMore, true);
    const next = await getQuestions("player", "?limit=2&offset=2");
    assert.deepEqual([...page.questions, ...next.questions].map((item) => item.postId), data.questions.map((item) => item.postId));
    assert.equal(next.hasMore, false);
    assert.deepEqual((await getQuestions("coach")).questions, []);
  } finally {
    sqlite.close();
  }
});
