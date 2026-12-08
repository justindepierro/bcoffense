import { getCustomTermOpts, getPlayerMuteUntil, getRecentFlaggedCount } from "./d1-threads.js";
import { ensureNotificationUser } from "./d1-notifications.js";
import { moderateContent, outcomeToStatus } from "./moderation.js";
import {
  DEFAULT_MANAGED_COACH_PERMISSIONS, canAccessCoachInbox, canModerateDiscussions, canRespondInCoachInbox,
  hasCoachPermission, isManagedCoachSession,
} from "./staff-access.js";
import {
  TEAM_STREAM_POST_ID, TEAM_STREAM_TAG_FENCE, TeamStreamError, assertTeamStreamScope, assertTeamStreamTagFence,
  isTeamStreamReference, publicTeamStreamTags, readReleasedTeamStreamCatalog, teamStreamTagFenceBinds, teamStreamTagsMatch,
  validateTeamStreamReleaseSelection,
} from "./team-stream.js";
import { normalizeTeamStreamTags, validateTeamStreamTags } from "./team-stream-tags.js";
import {
  TEAM_STREAM_TUTORIAL_FENCE, TUTORIAL_ONLY_BODY, assertTeamStreamTutorialFence, normalizeTeamStreamTutorials,
  teamStreamTutorialFenceBinds, teamStreamTutorialsMatch, validateTeamStreamTutorials,
} from "./team-stream-tutorials.js";

const MESSAGE_PAGE_SIZE = 25;
const MAX_REPLY_DEPTH = 16;
const TEAM_STREAM_REACTIONS = new Set(["like", "love", "nice", "fire", "ready"]);
const ACTIVE_SEASON_SQL = "ps.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = ps.team_id AND archived_at IS NULL)";
const ACTIVE_USER_SQL = "u.id = ? AND u.team_id = ps.team_id AND u.role = ? AND u.status = 'active'";
const POST_SQL = `ps.team_id = ? AND ps.id = ? AND ps.season_id IS ? AND ps.withdrawn_at IS NULL
  AND ps.post_to_bulletin = 1 AND ${ACTIVE_SEASON_SQL}`;
const DIRECT_ANSWER_SQL = `FROM team_stream_messages answer
  WHERE answer.team_id = m.team_id AND answer.post_id = m.post_id AND answer.parent_id = m.id
    AND answer.kind IN ('answer', 'reply') AND answer.author_id <> m.author_id AND answer.moderation_status = 'approved'`;
const MESSAGE_SELECT = `m.*,
  (m.kind = 'question' AND m.moderation_status = 'approved' AND EXISTS (SELECT 1 ${DIRECT_ANSWER_SQL})) AS has_answers,
  CASE WHEN m.moderation_status = 'approved' AND EXISTS (
    SELECT 1 ${DIRECT_ANSWER_SQL} AND answer.id = m.understood_reply_id
  ) THEN m.understood_at END AS effective_understood_at`;
const COMMENT_KEYS = ["feature:comments"];
const QUESTION_KEYS = ["feature:questions"];
const STAFF_RESPONSE_KEYS = ["feature:comments", "feature:questions"];
const STAFF_MODERATION_KEYS = ["feature:comments", "feature:edit_workspace"];
const DEFAULT_PERMISSION_JSON = JSON.stringify(DEFAULT_MANAGED_COACH_PERMISSIONS);
const MODERATION_QUEUE_SQL = `FROM team_stream_messages m JOIN team_stream_posts ps ON ps.team_id = m.team_id AND ps.id = m.post_id
  WHERE m.team_id = ? AND ps.withdrawn_at IS NULL AND ${ACTIVE_SEASON_SQL} AND m.moderation_status IN ('pending_review', 'blocked')`;

function actorKey(session) {
  return session.d1UserId ? `account:${session.d1UserId}` : `staff:${session.username}`;
}

function unavailableMessage() {
  return new TeamStreamError("This Bulletin Board message is unavailable.", 404, "stream_message_unavailable");
}

function feedbackUnavailable() {
  return new TeamStreamError("Your Bulletin Board discussion access changed.", 403, "stream_feedback_denied");
}

function threadCapabilities(session) {
  const participant = session.role === "player" ? Boolean(session.d1UserId) : session.role === "assistant";
  const canComment = participant || session.role === "assistant_coach" || hasCoachPermission(session, "feature:comments");
  const canAsk = participant || canAccessCoachInbox(session);
  return {
    canComment,
    canAsk,
    canReply: canComment,
    canAnswer: participant || canRespondInCoachInbox(session),
    canModerate: canModerateDiscussions(session),
    canTag: session.role !== "player" && (canComment || canAsk),
    canAttachTutorial: session.role !== "player" && canComment,
  };
}

export function canTagTeamStreamThread(session) {
  return threadCapabilities(session).canTag;
}

export function canAttachTeamStreamThreadTutorial(session) {
  return threadCapabilities(session).canAttachTutorial;
}

export function validateTeamStreamFeedbackScope(body, scope) {
  if (body.seasonId !== scope.seasonId) {
    throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
  }
}

export async function readTeamStreamFeedback(db, session, postIds) {
  if (!postIds.length) return new Map();
  // The thread only exposes approved messages whose full path is approved.
  // Traverse those branches once for the cards in this page.
  const { results = [] } = await db.prepare(`WITH RECURSIVE
    posts(id) AS (SELECT value FROM json_each(?1)),
    visible(post_id, id, kind, depth) AS (
      SELECT m.post_id, m.id, m.kind, 0 FROM posts JOIN team_stream_messages m
        ON m.team_id = ?2 AND m.post_id = posts.id AND m.parent_id IS NULL
      WHERE m.moderation_status = 'approved'
      UNION ALL
      SELECT m.post_id, m.id, m.kind, visible.depth + 1 FROM visible JOIN team_stream_messages m
        ON m.team_id = ?2 AND m.post_id = visible.post_id AND m.parent_id = visible.id
      WHERE m.moderation_status = 'approved' AND visible.depth < ${MAX_REPLY_DEPTH}
    ),
    message_counts AS (
      SELECT post_id, SUM(kind = 'question') AS questions, SUM(kind = 'comment') AS comments,
        SUM(depth > 0) AS replies FROM visible GROUP BY post_id
    )
    SELECT posts.id, message_counts.questions, message_counts.comments, message_counts.replies,
      (SELECT reaction FROM team_stream_reactions r
       WHERE r.team_id = ?2 AND r.post_id = posts.id AND r.actor_key = ?3) AS reaction,
      (SELECT json_group_object(reaction, total) FROM (
        SELECT r.reaction, COUNT(*) AS total FROM team_stream_reactions r
        WHERE r.team_id = ?2 AND r.post_id = posts.id GROUP BY r.reaction
      )) AS reaction_counts
    FROM posts LEFT JOIN message_counts ON message_counts.post_id = posts.id`)
    .bind(JSON.stringify(postIds), session.teamId, actorKey(session)).all();
  return new Map(results.map((row) => {
    const reactionCounts = JSON.parse(row.reaction_counts || "{}");
    return [row.id, {
      liked: row.reaction === "like", likeCount: reactionCounts.like || 0, reaction: row.reaction, reactionCounts,
      questionCount: Number(row.questions) || 0, commentCount: Number(row.comments) || 0, replyCount: Number(row.replies) || 0,
    }];
  }));
}

export async function setTeamStreamReaction(db, session, scope, postId, { reaction, liked }) {
  const legacy = reaction === undefined;
  if (legacy ? typeof liked !== "boolean" : reaction !== null && !TEAM_STREAM_REACTIONS.has(reaction)) {
    throw new TeamStreamError("Choose a Bulletin Board reaction.", 422, "stream_invalid_reaction");
  }
  const choice = legacy ? (liked ? "like" : null) : reaction;
  const memberSql = `(? IS NULL OR EXISTS (SELECT 1 FROM users u WHERE ${ACTIVE_USER_SQL}))`;
  const params = [actorKey(session), session.teamId, postId, scope.seasonId, session.d1UserId, session.d1UserId, session.role];
  const sql = choice
    ? `INSERT INTO team_stream_reactions (team_id, post_id, reaction, actor_key)
       SELECT ps.team_id, ps.id, ?, ? FROM team_stream_posts ps WHERE ${POST_SQL} AND ${memberSql}
       ON CONFLICT(team_id, post_id, actor_key) DO UPDATE SET reaction = excluded.reaction
       WHERE team_stream_reactions.reaction <> excluded.reaction`
    : `DELETE FROM team_stream_reactions AS r WHERE r.actor_key = ?${legacy ? " AND r.reaction = 'like'" : ""} AND EXISTS (
       SELECT 1 FROM team_stream_posts ps WHERE ${POST_SQL} AND ${memberSql} AND ps.team_id = r.team_id AND ps.id = r.post_id
       )`;
  await db.prepare(sql).bind(...(choice ? [choice, ...params] : params)).run();
  await assertTeamStreamScope(db, session.teamId, scope, false);
}

function formatMessage(row, authorId) {
  const tutorials = row.moderation_status === "approved" && row.approved_path !== 0 ? JSON.parse(row.tutorials_json || "[]") : [];
  return {
    id: row.id, postId: row.post_id, parentId: row.parent_id, kind: row.kind, body: row.tutorial_only ? "" : row.body,
    authorName: row.author_name, authorRole: row.author_role, createdAt: row.created_at,
    moderationStatus: row.moderation_status, isMine: row.author_id === authorId,
    tags: publicTeamStreamTags(row.tags_json),
    ...(tutorials.length ? { tutorials } : {}),
    playId: row.play_id, playLabel: row.play_label, hasAnswers: Boolean(row.has_answers),
    depth: row.depth ?? 0, understoodAt: row.effective_understood_at ?? null,
  };
}

export async function readTeamStreamThread(db, session, postId, before, exactId) {
  const { teamId } = session;
  const capabilities = threadCapabilities(session);
  const staticViewer = !session.d1UserId && session.role !== "player"
    ? await db.prepare("SELECT id FROM users WHERE email = ? AND team_id = ? AND status = 'active'")
      .bind(`${session.username}@bcoffense.internal`, teamId).first()
    : null;
  const viewerId = session.d1UserId || staticViewer?.id || null;
  // Start from the paginated candidates so D1 can use the post's time index.
  // Test each candidate's ancestry before applying the page's limit.
  const { results = [] } = await db.prepare(`WITH RECURSIVE
    recent AS (
      SELECT m.id, m.created_at FROM team_stream_messages m
      WHERE m.team_id = ?1 AND m.post_id = ?2
        AND (m.moderation_status = 'approved' OR m.author_id = ?3 OR ?4 = 1)
        ${before ? "AND (m.created_at, m.id) < (?, ?)" : ""}
        AND (m.parent_id IS NULL OR EXISTS (${approvedReplyPath("m.team_id", "m.post_id", "m.parent_id")}))
      ORDER BY m.created_at DESC, m.id DESC LIMIT ${MESSAGE_PAGE_SIZE + 1}
    ),
    page AS (SELECT id, created_at FROM recent ORDER BY created_at DESC, id DESC LIMIT ${MESSAGE_PAGE_SIZE}),
    selected AS (
      SELECT id FROM page
      UNION SELECT m.id FROM team_stream_messages m WHERE m.team_id = ?1 AND m.post_id = ?2 AND m.id = ?
        AND (m.moderation_status = 'approved' OR m.author_id = ?3 OR ?4 = 1)
        AND (m.parent_id IS NULL OR EXISTS (${approvedReplyPath("m.team_id", "m.post_id", "m.parent_id")}))
    ),
    path(message_id, id, parent_id, level) AS (
      SELECT m.id, m.id, m.parent_id, 0 FROM selected JOIN team_stream_messages m ON m.team_id = ?1 AND m.id = selected.id
      UNION ALL
      SELECT path.message_id, m.id, m.parent_id, path.level + 1 FROM path
      JOIN team_stream_messages m ON m.team_id = ?1 AND m.post_id = ?2 AND m.id = path.parent_id
      WHERE path.level < ${MAX_REPLY_DEPTH}
    ),
    depths AS (
      SELECT path.id, MAX(root.level - path.level) AS depth FROM path JOIN path root
        ON root.message_id = path.message_id AND root.parent_id IS NULL GROUP BY path.id
    )
    SELECT ${MESSAGE_SELECT}, depths.depth,
      (SELECT created_at || ':' || id FROM page ORDER BY created_at, id LIMIT 1) AS cursor,
      (SELECT COUNT(*) FROM recent) > ${MESSAGE_PAGE_SIZE} AS has_more
    FROM depths JOIN team_stream_messages m ON m.team_id = ?1 AND m.id = depths.id
    ORDER BY m.created_at, m.id`)
    .bind(teamId, postId, viewerId, Number(capabilities.canModerate), ...(before ? [before.createdAt, before.id] : []), exactId ?? null).all();
  if (exactId && !results.some((row) => row.id === exactId)) throw unavailableMessage();
  return {
    messages: results.map((row) => formatMessage(row, viewerId)),
    nextCursor: results[0]?.has_more ? results[0].cursor : null,
    ...capabilities, maxReplyDepth: MAX_REPLY_DEPTH,
  };
}

function normalizeMessage(input) {
  const { action: kind } = input;
  const tutorials = normalizeTeamStreamTutorials(input.tutorials, isTeamStreamReference);
  const body = input.body === undefined && tutorials.length ? "" : input.body;
  const id = typeof input.id === "string" ? input.id.toLowerCase() : "";
  const parentId = typeof input.parentId === "string" ? input.parentId.toLowerCase() : input.parentId ?? null;
  const playId = input.playId ?? null;
  const isReply = kind === "answer" || kind === "reply";
  if (!TEAM_STREAM_POST_ID.test(id) || (isReply ? typeof parentId !== "string" || !TEAM_STREAM_POST_ID.test(parentId) : parentId !== null)) {
    throw new TeamStreamError("A valid Bulletin Board message and reply target are required.");
  }
  if (typeof body !== "string" || (!body.trim() && !tutorials.length) || body.length > 2000 || /[\u0000\uD800-\uDFFF]/u.test(body)) {
    throw new TeamStreamError("Enter a message of up to 2,000 valid characters.");
  }
  if (playId !== null && (kind !== "question" || !isTeamStreamReference(playId))) {
    throw new TeamStreamError("Choose a released play from this post.", 422, "stream_invalid_reference");
  }
  const text = body.trim();
  return { id, parentId, playId, kind, body: text, tutorials, releaseRevision: input.releaseRevision ?? null,
    ...normalizeTeamStreamTags(input, text) };
}

function scopedActorSql(keys, rateLimited) {
  const permissionCheck = keys.length ? `AND (? = 0 OR (
    SELECT COUNT(DISTINCT trim(value)) FROM json_each(COALESCE(
      CASE WHEN json_valid(staff.permissions_json) THEN
        CASE WHEN json_type(staff.permissions_json) = 'array' THEN staff.permissions_json END
      END, ?))
    WHERE type = 'text' AND trim(value) IN (${keys.map(() => "?").join(", ")})
  ) = ${keys.length})` : "";
  return `EXISTS (SELECT 1 FROM users u LEFT JOIN staff_access staff ON staff.user_id = u.id AND staff.team_id = u.team_id
    WHERE ${ACTIVE_USER_SQL} ${permissionCheck} ${rateLimited ? `AND COALESCE(u.muted_until, 0) <= ? AND (
      (SELECT COUNT(*) FROM moderation_actions a JOIN discussion_posts d ON d.id = a.post_id
        WHERE d.author_id = u.id AND a.action IN ('auto_review', 'auto_block') AND a.created_at >= ?) +
      (SELECT COUNT(*) FROM team_stream_messages flagged WHERE flagged.team_id = u.team_id AND flagged.author_id = u.id
        AND flagged.mod_reason IS NOT NULL AND flagged.created_at >= ?)
    ) < 3` : ""})`;
}

function scopedActorBinds(session, authorId, keys) {
  return keys.length ? [authorId, session.role, Number(isManagedCoachSession(session)), DEFAULT_PERMISSION_JSON, ...keys] : [authorId, session.role];
}

// The SQL expressions come from server-side queries, never request values.
export function approvedReplyPath(teamId, postId, parentId) {
  return `WITH RECURSIVE ancestors AS (
    SELECT id, parent_id, kind, author_id, moderation_status, 1 AS level
    FROM team_stream_messages WHERE team_id = ${teamId} AND post_id = ${postId} AND id = ${parentId}
    UNION ALL
    SELECT ancestor.id, ancestor.parent_id, ancestor.kind, ancestor.author_id, ancestor.moderation_status, ancestors.level + 1
    FROM ancestors JOIN team_stream_messages ancestor
      ON ancestor.team_id = ${teamId} AND ancestor.post_id = ${postId} AND ancestor.id = ancestors.parent_id
    WHERE ancestors.level < ${MAX_REPLY_DEPTH}
  )
  SELECT id, kind, author_id, (SELECT MAX(level) FROM ancestors) AS reply_depth FROM ancestors
  WHERE level = 1 AND EXISTS (SELECT 1 FROM ancestors WHERE parent_id IS NULL)
    AND NOT EXISTS (SELECT 1 FROM ancestors WHERE moderation_status <> 'approved')`;
}

function readReplyParent(db, teamId, postId, parentId) {
  return db.prepare(approvedReplyPath("?1", "?2", "?3")).bind(teamId, postId, parentId).first();
}

export async function readApprovedTeamStreamMessageTutorials(db, teamId, postId, messageId) {
  const row = await db.prepare(`SELECT m.tutorials_json FROM team_stream_messages m
    WHERE m.team_id = ? AND m.post_id = ? AND m.id = ? AND m.moderation_status = 'approved'
      AND (m.parent_id IS NULL OR EXISTS (${approvedReplyPath("m.team_id", "m.post_id", "m.parent_id")}))`)
    .bind(teamId, postId, messageId).first();
  return JSON.parse(row?.tutorials_json || "[]");
}

async function readMessageReceipt(db, teamId, id) {
  return db.prepare(`WITH RECURSIVE ancestors(post_id, parent_id, level, moderation_status) AS (
      SELECT post_id, parent_id, 0, moderation_status FROM team_stream_messages WHERE team_id = ?1 AND id = ?2
      UNION ALL
      SELECT m.post_id, m.parent_id, ancestors.level + 1, m.moderation_status FROM ancestors JOIN team_stream_messages m
        ON m.team_id = ?1 AND m.post_id = ancestors.post_id AND m.id = ancestors.parent_id
      WHERE ancestors.level < ${MAX_REPLY_DEPTH}
    )
    SELECT ${MESSAGE_SELECT}, (SELECT MAX(level) FROM ancestors) AS depth,
      (EXISTS (SELECT 1 FROM ancestors WHERE parent_id IS NULL) AND
        NOT EXISTS (SELECT 1 FROM ancestors WHERE moderation_status <> 'approved')) AS approved_path
    FROM team_stream_messages m WHERE m.team_id = ?1 AND m.id = ?2`)
    .bind(teamId, id).first();
}

function moderationReceipt(status, outcome = null, displayWarning = null) {
  const held = status === "pending_review";
  const blocked = status === "blocked" || status === "rejected";
  return {
    outcome: outcome || (held ? "review" : blocked ? "block" : "allow"),
    displayWarning: displayWarning || (held ? "Your message is being reviewed before it's posted." : blocked ? "Your message could not be posted." : null),
  };
}

async function readPlayContext(env, teamId, scope, post, playId) {
  if (!playId) return null;
  const reference = post.playIds.includes(playId) || post.mentions.some((mention) => mention.kind === "play" && mention.id === playId);
  const play = reference ? (await readReleasedTeamStreamCatalog(env, teamId, scope)).plays.get(playId) : null;
  if (!play) throw new TeamStreamError("Choose an available play from this post.", 422, "stream_invalid_reference");
  return play.label;
}

export async function createTeamStreamMessage(env, session, scope, post, input) {
  const message = normalizeMessage(input);
  const { teamId } = session;
  const isQuestion = message.kind === "question";
  const isPlayer = session.role === "player";
  const { canAsk, canAnswer, canComment, canTag, canAttachTutorial } = threadCapabilities(session);
  if (isQuestion ? !canAsk : message.kind === "answer" ? !canAnswer : !canComment) throw feedbackUnavailable();
  if (message.tags.length && !canTag) {
    throw new TeamStreamError("Staff access is required to tag roster members.", 403, "stream_tag_denied");
  }
  if (message.tutorials.length && (!canAttachTutorial || isQuestion)) {
    throw new TeamStreamError("Staff can attach tutorial videos to comments and replies.", 403, "stream_tutorial_denied");
  }
  const authorId = await ensureNotificationUser(env.DB, session);
  if (!authorId) throw feedbackUnavailable();
  const verifyReplay = (row) => {
    if (row.post_id !== post.id || row.author_id !== authorId || row.kind !== message.kind ||
        (row.tutorial_only ? "" : row.body) !== message.body || row.parent_id !== message.parentId || row.play_id !== message.playId ||
        !teamStreamTagsMatch(row.tags_json, message.tags) || !teamStreamTutorialsMatch(JSON.parse(row.tutorials_json || "[]"), message.tutorials)) {
      throw new TeamStreamError("This message ID is unavailable. Start a new message to send different text.", 409, "stream_id_conflict");
    }
    return { message: formatMessage(row, authorId), moderation: moderationReceipt(row.moderation_status) };
  };
  const original = await readMessageReceipt(env.DB, teamId, message.id);
  if (original) return verifyReplay(original);

  const parent = message.parentId ? await readReplyParent(env.DB, teamId, post.id, message.parentId) : null;
  if (message.parentId && (!parent || (message.kind === "answer" && parent.kind !== "question"))) throw unavailableMessage();
  if (parent?.kind === "question" && (!canAnswer || (message.kind === "answer" && parent.author_id === authorId))) {
    throw feedbackUnavailable();
  }
  const keys = isQuestion ? QUESTION_KEYS : parent?.kind === "question" ? STAFF_RESPONSE_KEYS : COMMENT_KEYS;
  if (message.tutorials.length) validateTeamStreamReleaseSelection(scope, message.releaseRevision);
  const tutorialCatalog = message.tutorials.length ? readReleasedTeamStreamCatalog(env, teamId, scope) : null;
  const [playLabel, moderationOptions, selection, tutorials] = await Promise.all([
    readPlayContext(env, teamId, scope, post, message.playId), getCustomTermOpts(env.DB, teamId),
    validateTeamStreamTags(env, teamId, scope, message),
    tutorialCatalog?.then((catalog) => validateTeamStreamTutorials(env.DB, teamId, message.tutorials, catalog)) ?? [],
  ]);
  const moderation = moderateContent(message.body, {}, moderationOptions);
  const status = outcomeToStatus(moderation.outcome);
  const reason = status !== "approved" ? `Auto-${status === "blocked" ? "auto_block" : "auto_review"}: ${moderation.category} (severity ${moderation.severity})` : null;
  const now = Math.floor(Date.now() / 1000);
  const cutoff = now - 3600;
  const tutorialOnly = !message.body && tutorials.length > 0;
  const checkRelease = Boolean(message.playId || tutorials.length);
  const row = await env.DB.prepare(`INSERT INTO team_stream_messages
    (team_id, post_id, id, parent_id, kind, author_id, author_name, author_role, body,
      play_id, play_label, created_at, updated_at, moderation_status, mod_reason, tags_json, tag_recipients_json, tutorials_json, tutorial_only)
    SELECT ps.team_id, ps.id, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    FROM team_stream_posts ps WHERE ${POST_SQL}
      AND ${scopedActorSql(keys, isPlayer)}
      ${message.parentId ? `AND EXISTS (${approvedReplyPath("ps.team_id", "ps.id", "?")})` : ""}
      AND (? = 0 OR ? IS (SELECT player_release_revision FROM team_player_release_current WHERE team_id = ps.team_id))
      AND ${TEAM_STREAM_TAG_FENCE}
      AND ${TEAM_STREAM_TUTORIAL_FENCE}
    ON CONFLICT(team_id, id) DO NOTHING RETURNING *`)
    .bind(message.id, message.parentId, message.kind, authorId, String(session.label || session.role).trim().slice(0, 160),
      session.role, tutorialOnly ? TUTORIAL_ONLY_BODY : message.body, message.playId, playLabel, now, now, status, reason,
      JSON.stringify(selection.tags), JSON.stringify(selection.recipients.map(({ id }) => id)), JSON.stringify(tutorials), Number(tutorialOnly),
      teamId, post.id, scope.seasonId,
      ...scopedActorBinds(session, authorId, keys), ...(isPlayer ? [now, cutoff, cutoff] : []),
      ...(message.parentId ? [message.parentId] : []), Number(checkRelease), scope.releaseRevision,
      ...teamStreamTagFenceBinds(teamId, selection), ...teamStreamTutorialFenceBinds(teamId, tutorials)).first();
  if (row) return {
    message: formatMessage({ ...row, depth: parent?.reply_depth ?? 0 }, authorId),
    moderation: moderationReceipt(status, moderation.outcome, moderation.displayWarning),
    tutorialCatalog: await tutorialCatalog,
  };

  await assertTeamStreamScope(env.DB, teamId, scope, checkRelease);
  const concurrent = await readMessageReceipt(env.DB, teamId, message.id);
  if (concurrent) return verifyReplay(concurrent);
  await assertTeamStreamTagFence(env.DB, teamId, selection);
  await assertTeamStreamTutorialFence(env.DB, teamId, tutorials);
  if (message.parentId && !await readReplyParent(env.DB, teamId, post.id, message.parentId)) {
    throw unavailableMessage();
  }
  if (isPlayer) {
    const [muted, discussionFlags, boardFlags] = await Promise.all([
      getPlayerMuteUntil(env.DB, authorId), getRecentFlaggedCount(env.DB, authorId, 3600),
      env.DB.prepare(`SELECT COUNT(*) AS total FROM team_stream_messages WHERE team_id = ? AND author_id = ?
        AND mod_reason IS NOT NULL AND created_at >= ?`).bind(teamId, authorId, cutoff).first(),
    ]);
    if (muted) throw new TeamStreamError("You are temporarily unable to post.", 403, "stream_muted");
    if (discussionFlags + Number(boardFlags?.total || 0) >= 3) {
      throw new TeamStreamError("Your recent messages have been flagged multiple times. Try again later.", 429, "stream_rate_limited");
    }
  }
  throw feedbackUnavailable();
}

export async function acknowledgeTeamStreamQuestion(db, session, scope, postId, input) {
  const id = typeof input.id === "string" ? input.id.toLowerCase() : "";
  const replyId = typeof input.replyId === "string" ? input.replyId.toLowerCase() : null;
  if (!TEAM_STREAM_POST_ID.test(id) || (input.replyId != null && (!replyId || !TEAM_STREAM_POST_ID.test(replyId)))) {
    throw new TeamStreamError("Choose a valid Bulletin Board question and reply.");
  }
  const authorId = await ensureNotificationUser(db, session);
  if (!authorId) throw feedbackUnavailable();
  const now = Math.floor(Date.now() / 1000);
  const row = await db.prepare(`UPDATE team_stream_messages AS m SET
    understood_at = CASE WHEN EXISTS (SELECT 1 ${DIRECT_ANSWER_SQL} AND answer.id = m.understood_reply_id)
      THEN understood_at ELSE ?1 END,
    understood_reply_id = COALESCE(
      (SELECT answer.id ${DIRECT_ANSWER_SQL} AND answer.id = m.understood_reply_id),
      (SELECT answer.id ${DIRECT_ANSWER_SQL} AND (?2 IS NULL OR answer.id = ?2)
        ORDER BY answer.created_at DESC, answer.id DESC LIMIT 1)
    )
    WHERE m.team_id = ?3 AND m.post_id = ?4 AND m.id = ?5 AND m.kind = 'question'
      AND m.moderation_status = 'approved' AND m.author_id = ?6
      AND EXISTS (SELECT 1 ${DIRECT_ANSWER_SQL} AND (?2 IS NULL OR answer.id = ?2 OR answer.id = m.understood_reply_id))
      AND EXISTS (SELECT 1 FROM team_stream_posts ps WHERE ${POST_SQL} AND ${scopedActorSql([], false)})
    RETURNING *`)
    .bind(now, replyId, session.teamId, postId, id, authorId, session.teamId, postId, scope.seasonId, authorId, session.role).first();
  await assertTeamStreamScope(db, session.teamId, scope, false);
  if (row) return { message: formatMessage({ ...row, has_answers: true, effective_understood_at: row.understood_at }, authorId) };
  const question = await readMessageReceipt(db, session.teamId, id);
  if (question?.post_id !== postId || question.kind !== "question" || question.moderation_status !== "approved") throw unavailableMessage();
  if (question.author_id !== authorId) throw feedbackUnavailable();
  throw new TeamStreamError("A visible answer is required before you can mark it understood.", 409, "stream_answer_required");
}

export async function moderateTeamStreamMessage(db, session, scope, postId, input) {
  if (!canModerateDiscussions(session)) throw feedbackUnavailable();
  const id = typeof input.id === "string" ? input.id.toLowerCase() : "";
  if (!TEAM_STREAM_POST_ID.test(id) || !["approve", "reject"].includes(input.decision)) {
    throw new TeamStreamError("Choose a valid moderation decision.");
  }
  const reviewerId = await ensureNotificationUser(db, session);
  if (!reviewerId) throw feedbackUnavailable();
  const status = input.decision === "approve" ? "approved" : "rejected";
  const now = Math.floor(Date.now() / 1000);
  await db.prepare(`UPDATE team_stream_messages AS m SET moderation_status = ?, reviewed_by = ?, reviewed_at = ?, updated_at = ?
    WHERE m.team_id = ? AND m.post_id = ? AND m.id = ? AND m.moderation_status IN ('pending_review', 'blocked')
      AND (m.parent_id IS NULL OR EXISTS (${approvedReplyPath("m.team_id", "m.post_id", "m.parent_id")}))
      AND EXISTS (SELECT 1 FROM team_stream_posts ps WHERE ${POST_SQL} AND ${scopedActorSql(STAFF_MODERATION_KEYS, false)})`)
    .bind(status, reviewerId, now, now, session.teamId, postId, id, session.teamId, postId, scope.seasonId,
      ...scopedActorBinds(session, reviewerId, STAFF_MODERATION_KEYS)).run();
  await assertTeamStreamScope(db, session.teamId, scope, false);
  const row = await readMessageReceipt(db, session.teamId, id);
  if (row?.post_id !== postId) throw unavailableMessage();
  if (row.moderation_status !== status || row.reviewed_at === null) {
    throw new TeamStreamError("This moderation decision is no longer available.", 409, "stream_moderation_changed");
  }
  return { message: formatMessage(row, reviewerId) };
}

export async function countTeamStreamModerationQueue(db, teamId) {
  const row = await db.prepare(`SELECT COUNT(*) AS total ${MODERATION_QUEUE_SQL}`).bind(teamId).first();
  return Number(row?.total) || 0;
}

export async function listTeamStreamModerationQueue(db, teamId, { cursor, limit }) {
  const { results = [] } = await db.prepare(`SELECT 'bulletin:' || m.id AS id, m.id AS bulletin_message_id,
    m.post_id AS bulletin_post_id, m.kind AS post_type, m.body, m.author_id, m.author_name, m.author_role,
    m.created_at, m.moderation_status, m.play_id, m.play_label AS play_signature, m.mod_reason, 1 AS review_pending
    ${MODERATION_QUEUE_SQL}
    ${cursor ? "AND (m.created_at, 'bulletin:' || m.id) > (?, ?)" : ""}
    ORDER BY m.created_at, m.id LIMIT ?`).bind(teamId, ...(cursor ? [cursor.at, cursor.id] : []), limit).all();
  return results;
}
