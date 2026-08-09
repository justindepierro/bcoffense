import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const source = (file) => readFile(new URL(file, `file://${root}/`), "utf8");
const [syncRoute, awardsRoute, leaderboard, client] = await Promise.all([
  source("functions/api/leaderboard/sync.js"),
  source("functions/api/leaderboard/awards.js"),
  source("functions/_lib/d1-leaderboard.js"),
  source("js/player-quiz-sync.js"),
]);

assert.match(syncRoute, /session\.role !== "player" \|\| !session\.d1UserId/, "attempt sync requires a verified D1 player account");
assert.match(syncRoute, /MAX_LEADERBOARD_PAYLOAD_BYTES[\s\S]*request\.text\(\)/, "attempt sync limits the parsed request body");
assert.match(leaderboard, /Player quiz sync cannot submit rewards or stickers/, "player attempt sync rejects reward and sticker writes");
assert.match(leaderboard, /playerName: cleanPlayerName\(null, session\)/, "attempt credit is derived from the session identity");
assert.match(leaderboard, /ON CONFLICT\(team_id, id\) DO NOTHING/, "attempt IDs are idempotent and immutable after first write");
assert.match(awardsRoute, /hasCoachPermission\(session, "tab:leaderboard"\)/, "award sync is staff-authorized");
assert.match(awardsRoute, /Staff award sync cannot submit quiz attempts/, "award sync cannot write quiz attempts");
assert.match(leaderboard, /async function resolveTeamPlayer[\s\S]*u\.role = 'player'[\s\S]*u\.status = 'active'/, "award targets resolve to active team player accounts");
assert.match(leaderboard, /r\.awardedBy = cleanPlayerName\(null, session\)/, "server stamps the reward author");
assert.match(client, /function buildPlayerLeaderboardSyncPayload\(\)[\s\S]*attempts:[\s\S]*?\n    \};/, "player payload contains attempts only");
assert.match(client, /function buildStaffLeaderboardAwardsPayload[\s\S]*rewards:[\s\S]*stickers:/, "staff payload carries awards separately");
assert.match(client, /"\/api\/leaderboard\/awards"/, "staff award sync uses the staff-only endpoint");

console.log("leaderboard authorization contract passed");
