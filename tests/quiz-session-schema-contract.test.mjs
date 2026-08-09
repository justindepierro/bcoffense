import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const sql = await readFile(new URL("migrations/0027_quiz_sessions.sql", `file://${root}/`), "utf8");

assert.match(sql, /CREATE TABLE IF NOT EXISTS player_quiz_sessions/, "quiz session ledger exists");
assert.match(sql, /release_revision TEXT NOT NULL/, "sessions are pinned to immutable release revisions");
assert.match(sql, /user_id\s+TEXT NOT NULL REFERENCES users/, "sessions have a server-owned player identity");
assert.match(sql, /CREATE TABLE IF NOT EXISTS player_quiz_session_questions/, "per-question session evidence exists");
assert.match(sql, /answer_key_hash\s+TEXT NOT NULL/, "correct answer keys are retained as hashes, not browser results");
assert.match(sql, /answered_choice/, "only the submitted choice is recorded");
assert.match(sql, /UNIQUE \(session_id, question_id\)/, "a question cannot be inserted twice into one session");

console.log("quiz session schema contract passed");
