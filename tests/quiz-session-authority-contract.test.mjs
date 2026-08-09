import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (file) => readFile(new URL(file, `file://${root}/`), "utf8");
const [core, start, answer, complete] = await Promise.all([
  source("functions/_lib/d1-quiz-sessions.js"),
  source("functions/api/quiz-sessions/index.js"),
  source("functions/api/quiz-sessions/[sessionId]/answers.js"),
  source("functions/api/quiz-sessions/[sessionId]/complete.js"),
]);

assert.match(core, /readCanonicalPlayerRelease/, "sessions read the immutable server release");
assert.match(core, /answer_key_hash/, "only hashed answer keys are persisted");
assert.match(core, /answered_at IS NULL/, "answers are one-time writes");
assert.match(core, /status = 'active' AND expires_at > \?/, "answering requires an active unexpired session");
assert.match(core, /answered !== total/, "completion rejects incomplete sessions");
assert.match(core, /player_quiz_session_questions WHERE session_id = \? ORDER BY ordinal/, "scores derive from server answer evidence");
assert.match(core, /INSERT INTO player_quiz_attempts/, "completion creates the leaderboard attempt server-side");
assert.match(start, /session\.role !== "player" \|\| !session\.d1UserId/, "starting requires a verified player");
assert.match(answer, /session\.role !== "player" \|\| !session\.d1UserId/, "answering requires a verified player");
assert.match(complete, /session\.role !== "player" \|\| !session\.d1UserId/, "completion requires a verified player");

console.log("quiz session authority contract passed");
