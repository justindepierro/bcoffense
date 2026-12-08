import { parseCoachPermissions } from "./staff-access.js";
import { formatTeamStreamAudience, teamStreamAudienceChanged } from "./team-stream-audience.js";
import { assertTeamStreamTutorialFence, TEAM_STREAM_TUTORIAL_FENCE, teamStreamTutorialFenceBinds } from "./team-stream-tutorials.js";
import { sha256Hex } from "./workspace-revisions.js";
import {
  TEAM_STREAM_ATTACHMENT_SOURCE_FENCE, TEAM_STREAM_POST_ID, TEAM_STREAM_PUBLISHER_FENCE, TEAM_STREAM_TAG_FENCE, TeamStreamError, assertTeamStreamScope,
  assertTeamStreamAttachmentSourceFence, assertTeamStreamTagFence, canPublishTeamStream, publishTeamStreamPost, readTeamStreamScope,
  teamStreamAttachmentSourceFenceBinds, teamStreamPublisherFenceBinds,
  teamStreamTagFenceBinds, validateTeamStreamPostForPublication,
} from "./team-stream.js";

const QUEUE_PAGE_SIZE = 20;
const MAX_PUBLISH_TIME = 253402300799;
const SCHEDULE_ZONE = /^[A-Za-z][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_.+-]+)*$/;
const BLOCK_REASONS = {
  stream_publish_denied: "The author’s publishing access changed.",
  stream_season_changed: "The season is no longer active.",
  attachment_unavailable: "An attached photo or PDF is no longer available. Replace it before scheduling a new post.",
  stream_invalid_reference: "An attached play or practice changed. Review the attachments before scheduling a new post.",
  stream_schedule_release_unavailable: "The player release is unavailable. Publish the team’s playbook before rescheduling.",
  stream_tags_changed: "The tagged roster changed. Review the recipients before scheduling a new post.",
  stream_invalid_tag: "A tagged player or group changed. Review the recipients before scheduling a new post.",
  stream_audience_changed: "The roster changed. Review the audience before scheduling a new post.",
  stream_invalid_audience: "This post’s audience needs a review before it can publish.",
  stream_invalid_poll: "The poll closed before this post could publish.",
};

export function canScheduleTeamStreamPosts(session) {
  return Boolean(session?.d1UserId && canPublishTeamStream(session));
}

function requirePublishAccess(session) {
  if (!canPublishTeamStream(session)) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
}

function invalidSchedule(message) {
  return new TeamStreamError(message, 422, "stream_invalid_schedule");
}

function scheduleChanged() {
  return new TeamStreamError("This scheduled post has changed. Reopen the schedule and try again.", 409, "stream_schedule_changed");
}

function normalizePublishTime({ publishAt, timeZone }) {
  if (!Number.isSafeInteger(publishAt) || publishAt < 1 || publishAt > MAX_PUBLISH_TIME) {
    throw invalidSchedule("Choose a valid publish date and time.");
  }
  if (typeof timeZone !== "string" || timeZone.length > 64 || !SCHEDULE_ZONE.test(timeZone)) {
    throw invalidSchedule("Choose a valid time zone for the post.");
  }
  try {
    new Intl.DateTimeFormat("en-US", { timeZone });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw invalidSchedule("Choose a valid time zone for the post.");
  }
  return { publishAt, timeZone };
}

function validateFuturePublishTime(publishAt, pollClose) {
  if (publishAt <= Math.floor(Date.now() / 1000)) throw invalidSchedule("Choose a publish time in the future.");
  if (pollClose && pollClose <= publishAt) throw invalidSchedule("Choose a publish time before the poll closes.");
}

function scheduleCard(row) {
  const audience = formatTeamStreamAudience(row.audience_json);
  return {
    id: row.id, text: row.preview_text, publishAt: row.publish_at, timeZone: row.time_zone,
    notifyTeam: Boolean(row.notify_team), hasTags: Boolean(row.has_tags), revision: row.revision, authorName: row.author_name, status: row.status,
    ...(audience ? { audience } : {}),
    ...(row.status === "blocked" ? { error: BLOCK_REASONS[row.error_code] || "This post needs a review before it can publish." } : {}),
  };
}

const SCHEDULE_CARD_FIELDS = `COALESCE(json_array_length(payload_json, '$.tags'), 0) > 0 AS has_tags,
  json_extract(payload_json, '$.audience') AS audience_json`;

function readScheduledPost(db, teamId, id) {
  return db.prepare(`SELECT *, ${SCHEDULE_CARD_FIELDS} FROM team_stream_scheduled_posts WHERE team_id = ? AND id = ?`)
    .bind(teamId, id).first();
}

export async function listScheduledTeamStreamPosts(db, session, scope, after) {
  requirePublishAccess(session);
  const { teamId } = session;
  const bounds = after ? [after.createdAt, after.id] : [];
  const { results = [] } = await db.prepare(`SELECT id, preview_text, publish_at, time_zone, notify_team, revision, author_name, status, error_code,
      ${SCHEDULE_CARD_FIELDS} FROM team_stream_scheduled_posts
    WHERE team_id = ? AND season_id IS ? AND status IN ('scheduled', 'blocked') AND (? = 1 OR author_user_id = ?)
      ${after ? "AND (publish_at, id) > (?, ?)" : ""}
    ORDER BY publish_at, id LIMIT ?`)
    .bind(teamId, scope.seasonId, Number(session.role === "admin"), session.d1UserId, ...bounds, QUEUE_PAGE_SIZE + 1).all();
  await assertTeamStreamScope(db, teamId, scope, false);
  const items = results.slice(0, QUEUE_PAGE_SIZE).map(scheduleCard);
  const last = items.at(-1);
  return { items, nextCursor: last && results.length > QUEUE_PAGE_SIZE ? `${last.publishAt}:${last.id}` : null };
}

export async function scheduleTeamStreamPost(env, session, scope, input, options) {
  requirePublishAccess(session);
  if (!session.d1UserId) {
    throw new TeamStreamError("Sign in with a named staff account to schedule posts.", 403, "stream_schedule_named_account_required");
  }
  if (input.seasonId !== scope.seasonId) {
    throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
  }
  const { teamId, d1UserId } = session;
  const db = env.DB;
  const { publishAt, timeZone } = normalizePublishTime(options);
  const digest = await sha256Hex(JSON.stringify([JSON.stringify(input), publishAt, timeZone]));
  const replay = (row) => {
    if (row.author_user_id !== d1UserId || row.season_id !== scope.seasonId || row.creation_digest !== digest || row.status === "canceled") {
      throw scheduleChanged();
    }
    return scheduleCard(row);
  };
  // An exact retry can arrive after the original time or the publish receipt.
  const saved = await readScheduledPost(db, teamId, input.id);
  if (saved) return replay(saved);

  validateFuturePublishTime(publishAt, input.poll?.closesAt);
  const { selection, tutorials, audience } = await validateTeamStreamPostForPublication(env, session, scope, input);
  // Store the reviewed group labels for the private queue. The clock job
  // still resolves the members again and checks the original roster revision.
  const payload = JSON.stringify(audience.snapshot?.kind === "groups"
    ? { ...input, audience: { ...input.audience, groups: audience.snapshot.groups } } : input);
  const authorName = String(session.label || "Coach").trim().slice(0, 160) || "Coach";
  const preview = input.event?.details?.title || input.body.trim() || input.poll?.question || "Post with attachments";
  const created = await db.prepare(`INSERT INTO team_stream_scheduled_posts
    (team_id, season_id, id, author_user_id, author_name, payload_json, preview_text, notify_team, time_zone, publish_at, creation_digest)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? > unixepoch()
      AND ? IS (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
      AND (? = 0 OR ? IS (SELECT player_release_revision FROM team_player_release_current WHERE team_id = ?))
      AND ${TEAM_STREAM_PUBLISHER_FENCE} AND ${TEAM_STREAM_TAG_FENCE} AND ${TEAM_STREAM_TAG_FENCE} AND ${TEAM_STREAM_TUTORIAL_FENCE}
      AND ${TEAM_STREAM_ATTACHMENT_SOURCE_FENCE}
      AND NOT EXISTS (SELECT 1 FROM team_stream_posts WHERE team_id = ? AND id = ?)
    ON CONFLICT(team_id, id) DO NOTHING
    RETURNING *, ${SCHEDULE_CARD_FIELDS}`)
    .bind(teamId, scope.seasonId, input.id, d1UserId, authorName, payload, preview, Number(input.notifyTeam), timeZone, publishAt, digest, publishAt,
      scope.seasonId, teamId, Number(input.hasReferences), scope.releaseRevision, teamId,
      ...teamStreamPublisherFenceBinds(session), ...teamStreamTagFenceBinds(teamId, selection),
      ...teamStreamTagFenceBinds(teamId, audience), ...teamStreamTutorialFenceBinds(teamId, tutorials),
      ...teamStreamAttachmentSourceFenceBinds(teamId, scope.seasonId, input.attachments), teamId, input.id).first();
  if (created) return scheduleCard(created);

  const concurrent = await readScheduledPost(db, teamId, input.id);
  if (concurrent) return replay(concurrent);
  await assertTeamStreamScope(db, teamId, scope, input.hasReferences);
  validateFuturePublishTime(publishAt, input.poll?.closesAt);
  await assertTeamStreamTagFence(db, teamId, selection);
  await assertTeamStreamTagFence(db, teamId, audience, teamStreamAudienceChanged);
  await assertTeamStreamTutorialFence(db, teamId, tutorials);
  await assertTeamStreamAttachmentSourceFence(db, teamId, scope.seasonId, input.attachments);
  if (await db.prepare("SELECT 1 FROM team_stream_posts WHERE team_id = ? AND id = ?").bind(teamId, input.id).first()) throw scheduleChanged();
  throw new TeamStreamError("Your team publishing access changed.", 403, "stream_publish_denied");
}

export async function changeScheduledTeamStreamPost(db, session, scope, body) {
  requirePublishAccess(session);
  const id = typeof body.postId === "string" ? body.postId.toLowerCase() : "";
  const revision = body.scheduleRevision;
  if (!TEAM_STREAM_POST_ID.test(id) || !Number.isSafeInteger(revision) || revision < 0 || revision >= Number.MAX_SAFE_INTEGER) {
    throw invalidSchedule("Choose a current scheduled post and try again.");
  }
  const cancel = body.action === "cancel-scheduled";
  const { teamId, d1UserId } = session;
  const targetTime = cancel ? null : normalizePublishTime(body);
  const authorized = (row) => {
    if (!row || row.season_id !== scope.seasonId || (session.role !== "admin" && row.author_user_id !== d1UserId)) {
      throw new TeamStreamError("This scheduled post is unavailable.", 404, "stream_scheduled_post_unavailable");
    }
    return row;
  };
  const isReplay = (row) => row.revision === revision + 1 && (cancel ? row.status === "canceled"
    : row.status !== "canceled" && row.publish_at === targetTime.publishAt && row.time_zone === targetTime.timeZone);
  const response = (row) => cancel ? { postId: id } : { item: scheduleCard(row) };
  const saved = authorized(await readScheduledPost(db, teamId, id));
  if (isReplay(saved)) return response(saved);
  if (saved.revision !== revision || !["scheduled", "blocked"].includes(saved.status)) throw scheduleChanged();
  if (targetTime) validateFuturePublishTime(targetTime.publishAt, JSON.parse(saved.payload_json).poll?.closesAt);

  const changed = await db.prepare(`UPDATE team_stream_scheduled_posts SET revision = revision + 1, retry_at = 0, error_code = NULL,
      ${cancel ? "status = 'canceled', payload_json = NULL, preview_text = ''" : "status = 'scheduled', publish_at = ?, time_zone = ?"}
    WHERE team_id = ? AND season_id IS ? AND id = ? AND revision = ? AND status IN ('scheduled', 'blocked')
      AND season_id IS (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
      AND (? = 1 OR author_user_id = ?) AND ${TEAM_STREAM_PUBLISHER_FENCE}
      ${cancel ? "" : "AND ? > unixepoch()"}
    RETURNING *, ${SCHEDULE_CARD_FIELDS}`)
    .bind(...(cancel ? [] : [targetTime.publishAt, targetTime.timeZone]), teamId, scope.seasonId, id, revision, teamId,
      Number(session.role === "admin"), d1UserId, ...teamStreamPublisherFenceBinds(session), ...(cancel ? [] : [targetTime.publishAt])).first();
  if (changed) return response(changed);
  await assertTeamStreamScope(db, teamId, scope, false);
  const concurrent = authorized(await readScheduledPost(db, teamId, id));
  if (isReplay(concurrent)) return response(concurrent);
  throw scheduleChanged();
}

export async function publishDueTeamStreamPosts(env, { limit = 2 } = {}) {
  const db = env.DB;
  const { results = [] } = await db.prepare(`SELECT scheduled.*, u.role, u.status AS user_status, access.permissions_json
    FROM team_stream_scheduled_posts scheduled
    LEFT JOIN users u ON u.id = scheduled.author_user_id AND u.team_id = scheduled.team_id
    LEFT JOIN staff_access access ON access.user_id = u.id AND access.team_id = u.team_id
    WHERE scheduled.status = 'scheduled' AND scheduled.publish_at <= unixepoch() AND scheduled.retry_at <= unixepoch()
    ORDER BY scheduled.publish_at, scheduled.team_id, scheduled.id LIMIT ?`).bind(limit).all();
  const outcome = { due: results.length, published: [], blocked: 0, deferred: 0 };
  for (const row of results) {
    const { team_id: teamId, id: postId, revision } = row;
    const session = { teamId, d1UserId: row.author_user_id, role: row.role, label: row.author_name,
      managedCoach: row.role === "coach", permissions: parseCoachPermissions(row.permissions_json) };
    try {
      if (row.user_status !== "active") {
        throw new TeamStreamError(BLOCK_REASONS.stream_publish_denied, 403, "stream_publish_denied");
      }
      requirePublishAccess(session);
      const scope = await readTeamStreamScope(db, teamId);
      const input = JSON.parse(row.payload_json);
      // Accept a newer release only if the same selected references are
      // still available. Roster tags on the other hand must reach the
      // exact reviewed audience, so their original digest remains fixed.
      if (input.hasReferences) {
        if (!scope.releaseRevision) {
          throw new TeamStreamError(BLOCK_REASONS.stream_schedule_release_unavailable, 422, "stream_schedule_release_unavailable");
        }
        input.releaseRevision = scope.releaseRevision;
      }
      const { inserted } = await publishTeamStreamPost(env, session, teamId, scope, input, { scheduleRevision: revision });
      if (inserted) outcome.published.push({ teamId, postId });
    } catch (error) {
      if (error instanceof TeamStreamError && error.code === "stream_schedule_changed") continue;
      const blocked = error instanceof TeamStreamError && error.status < 500 && error.code !== "stream_release_changed";
      if (blocked) {
        const result = await db.prepare(`UPDATE team_stream_scheduled_posts SET status = 'blocked', error_code = ?
          WHERE team_id = ? AND id = ? AND revision = ? AND status = 'scheduled'`).bind(error.code, teamId, postId, revision).run();
        outcome.blocked += Number(result.meta?.changes || 0);
      } else {
        const result = await db.prepare(`UPDATE team_stream_scheduled_posts SET retry_at = unixepoch() + 60
          WHERE team_id = ? AND id = ? AND revision = ? AND status = 'scheduled'`).bind(teamId, postId, revision).run();
        outcome.deferred += Number(result.meta?.changes || 0);
      }
    }
  }
  return outcome;
}
