/**
 * Moderation mute target contract.
 *
 * A mute is a player posting restriction. It must never become a way for one
 * staff member to disable another staff or administrator account.
 */

import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const threads = await readFile(new URL("functions/_lib/d1-threads.js", `file://${root}/`), "utf8");
const moderationAction = threads.slice(threads.indexOf("export async function moderatePostAction"));

assert.match(
  moderationAction,
  /const muteTarget = await db\.prepare\(\s*"SELECT id FROM users WHERE id = \? AND team_id = \? AND role = 'player' LIMIT 1",\s*\)\.bind\(post\.author_id \|\| "", teamId\)\.first\(\);\s*if \(!muteTarget\) return \{ error: "Only player accounts can be muted\." \};/,
  "a mute is rejected before post mutation unless its author is a player on the current team",
);
assert.match(
  moderationAction,
  /UPDATE users SET muted_until = \?, updated_at = \? WHERE id = \? AND team_id = \? AND role = 'player'/,
  "the mute write repeats team and player-role checks to fail closed on a concurrent role change",
);

const targetGuard = moderationAction.indexOf("const muteTarget");
const postMutation = moderationAction.indexOf("UPDATE discussion_posts SET moderation_status");
assert.ok(targetGuard >= 0 && targetGuard < postMutation, "staff/admin targets fail before the post is changed");

console.log("moderation mute target contract passed");
