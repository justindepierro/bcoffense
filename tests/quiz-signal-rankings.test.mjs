import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

const quiz = { _normalizeQuizPlayerName: (name) => name.trim() };
runInNewContext(readFileSync(new URL("../js/script-quiz-progress.js", import.meta.url), "utf8"), quiz);

for (const [mode, build, metric] of [
  ["signal-sprint", quiz._buildSignalSprintLeaderboardRows, "averageAnswerMs"],
  ["signal-battle", quiz._buildSignalBattleLeaderboardRows, "averageReactionMs"],
  ["signal-heat", quiz._buildSignalHeatCheckLeaderboardRows, "bestStreak"],
]) {
  const base = { sourceType: "signal", quizMode: mode, weekKey: "current", answered: 5, correct: 4 };
  const slow = { ...base, player: "Pat", durationMs: 5000, bestStreak: 2 };
  const best = { ...slow, durationMs: 2500, bestStreak: 4, signalCategoryMultiplier: 2 };
  const previous = { ...best, weekKey: "previous", correct: 5, bestStreak: 5 };
  const attempts = [null, slow, best, slow, previous, { ...slow, player: "Lee" },
    { ...best, quizMode: "other" }, { ...best, sourceType: "other" }];
  const rows = build(attempts, "Guest", "current");
  assert.equal(rows.length, 2);
  assert.equal(rows[0].attempt, best);
  assert.equal(rows[0].attempts, 3);
  assert.equal(rows[0].percent, 80);
  assert.equal(rows[0].wrong, 1);
  assert.equal(rows[0][metric], mode === "signal-heat" ? 4 : 500);
  if (mode === "signal-heat") assert.equal(rows[0].multiplier, 2);
  assert.equal(rows[1].rank, 2);
  assert.equal(build(attempts, "Guest")[0].attempt, previous);

  const [empty] = build(attempts, "Guest", "missing");
  assert.equal(empty.name, "Guest");
  assert.equal(empty.empty, true);
  assert.equal(empty[metric], 0);
  const tied = Array.from("LKJIHGFEDCBA", (player) => ({ ...base, player }));
  assert.equal(build(tied, "Guest").map((row) => row.name).join(""), "ABCDEFGHIJ");
}
