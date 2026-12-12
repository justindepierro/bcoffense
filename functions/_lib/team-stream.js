import { readCanonicalPlayerReleaseWithPointer } from "./player-release.js";
import { hasCoachPermission, isManagedCoachSession } from "./staff-access.js";
import { TeamStreamError } from "./team-stream-errors.js";
import {
  assertTeamStreamAudienceFeatures, formatTeamStreamAudience, normalizeTeamStreamAudience, rejectTeamStreamAudienceEdit,
  teamStreamAudienceChanged, teamStreamPlayerAudienceSql, validateTeamStreamAudience,
} from "./team-stream-audience.js";
import { resolveTeamStreamAttachments, teamStreamAttachmentUnavailable } from "./team-stream-attachment-storage.js";
import { normalizeTeamStreamBodyFormat, retainTeamStreamBodyFormat } from "./team-stream-body-format.js";
import { normalizeTeamStreamEvent, teamStreamEventLifecycle, teamStreamLocalDate } from "./team-stream-events.js";
import {
  PLAY_REVIEW_ONLY_BODY, formatTeamStreamPlayReview, normalizeTeamStreamPlayReview, playReviewRequest, resolveTeamStreamPlayReview,
} from "./team-stream-play-review.js";
import { normalizeTeamStreamPoll, pollClosesInPast, pollIsLocked, pollRequest } from "./team-stream-poll.js";
import { normalizeTeamStreamTags, readTeamStreamTagDirectory, teamStreamTagsChanged, validateTeamStreamTags } from "./team-stream-tags.js";
import {
  TEAM_STREAM_TUTORIAL_FENCE, TUTORIAL_ONLY_BODY, assertTeamStreamTutorialFence, formatTeamStreamTutorials,
  normalizeTeamStreamTutorials, sameTeamStreamTutorial, teamStreamTutorialFenceBinds, teamStreamTutorialsMatch,
  validateTeamStreamTutorials,
} from "./team-stream-tutorials.js";
import { sha256Hex } from "./workspace-revisions.js";

export { TeamStreamError } from "./team-stream-errors.js";

export const TEAM_STREAM_POST_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
const RELEASE_REVISION = /^[0-9a-f]{64}$/;
const CONTROL_CHARACTER = /[\u0000-\u001f\u007f]/u;
const PAGE_SIZE = 20;
const MAX_ATTACHED_PLAYS = 8;
const MAX_ATTACHED_FILES = 4;
const MAX_MENTIONS = 12;
const READ_ROLES = new Set(["player", "admin", "coach", "assistant", "assistant_coach"]);
export const TEAM_STREAM_PUBLISHER_FENCE = `(? IS NULL OR EXISTS (
  SELECT 1 FROM users u LEFT JOIN staff_access staff ON staff.user_id = u.id AND staff.team_id = u.team_id
  WHERE u.id = ? AND u.team_id = ? AND u.role = ? AND u.status = 'active'
    AND (u.role != 'coach' OR EXISTS (
      SELECT 1 FROM json_each(CASE WHEN json_valid(staff.permissions_json) THEN staff.permissions_json ELSE '[]' END)
      WHERE value = 'feature:publish_team'
    ))
))`;
const POST_EDIT_FENCE = `team_id = ? AND season_id IS ? AND id = ? AND author_key = ? AND revision = ? AND withdrawn_at IS NULL
  AND season_id IS (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
  AND (? = 0 OR ? IS (SELECT player_release_revision FROM team_player_release_current WHERE team_id = ?))
  AND ${TEAM_STREAM_PUBLISHER_FENCE}`;
const MAX_SHARE_CANDIDATES = 256;

export const TEAM_STREAM_TAG_FENCE = `(? = 0 OR (
  ? IS (SELECT workspace_revision FROM team_workspace_current WHERE team_id = ?)
  AND NOT EXISTS (
    SELECT 1 FROM json_each(?) chosen
    WHERE NOT EXISTS (
      SELECT 1 FROM users u WHERE u.id = json_extract(chosen.value, '$.id') AND u.team_id = ?
        AND u.email = json_extract(chosen.value, '$.accountEmail') AND u.role = 'player' AND u.status = 'active'
    )
  )
))`;

export function teamStreamTagFenceBinds(teamId, { workspaceRevision = null, recipients = [] }) {
  return [Number(Boolean(workspaceRevision)), workspaceRevision, teamId, JSON.stringify(recipients), teamId];
}

export async function assertTeamStreamTagFence(db, teamId, selection, onChange = teamStreamTagsChanged) {
  if (!selection.workspaceRevision) return;
  const row = await db.prepare(`SELECT ${TEAM_STREAM_TAG_FENCE} AS valid`)
    .bind(...teamStreamTagFenceBinds(teamId, selection)).first();
  if (!row?.valid) throw onChange();
}

export function publicTeamStreamTags(storedTags) {
  const tags = JSON.parse(storedTags || "[]");
  return tags.map(({ kind, label, start, end }) => ({ kind, label, start, end }));
}

export function teamStreamTagsMatch(storedTags, requested) {
  const saved = JSON.parse(storedTags || "[]");
  return saved.length === requested.length && saved.every(({ kind, id, start, end }, i) => {
    const tag = requested[i];
    return tag.kind === kind && tag.id === id && tag.start === start && tag.end === end;
  });
}

export function canPublishTeamStream(session) {
  return ["admin", "coach", "assistant", "assistant_coach"].includes(session?.role) &&
    (!isManagedCoachSession(session) || hasCoachPermission(session, "feature:publish_team"));
}

export function isTeamStreamReadRole(role) {
  return READ_ROLES.has(role);
}

export function teamStreamPublisherFenceBinds(session) {
  const staffUserId = session.d1UserId || null;
  return [staffUserId, staffUserId, session.teamId, session.role];
}

export function teamStreamAuthorKey(session) {
  return session.d1UserId ? `account:${session.d1UserId}` : `staff:${session.username}`;
}

export function canEditTeamStreamPost(session, post) {
  return canPublishTeamStream(session) && teamStreamAuthorKey(session) === post.author_key;
}

function canManageTeamStreamVisibility(session, post) {
  return canPublishTeamStream(session) && (session.role === "admin" || teamStreamAuthorKey(session) === post.author_key);
}

export async function readTeamStreamScope(db, teamId) {
  const scope = await db.prepare(`SELECT
    time_zone AS timeZone,
    (SELECT season_id FROM team_seasons WHERE team_id = teams.id AND archived_at IS NULL) AS seasonId,
    (SELECT player_release_revision FROM team_player_release_current WHERE team_id = teams.id) AS releaseRevision
    FROM teams WHERE id = ?`).bind(teamId).first();
  if (!scope) throw new TeamStreamError("Bulletin Board is unavailable for this account.", 503, "stream_unavailable");
  return scope;
}

function seasonAdvanced() {
  return new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
}

function releaseAdvanced() {
  return new TeamStreamError("Player practice changed. Select released plays or practices again.", 409, "stream_release_changed");
}

export function validateTeamStreamReleaseSelection(scope, revision) {
  if (!scope.releaseRevision || scope.releaseRevision !== revision) throw releaseAdvanced();
}

export async function assertTeamStreamScope(db, teamId, expected, checkRelease) {
  const current = await readTeamStreamScope(db, teamId);
  if (current.seasonId !== expected.seasonId) throw seasonAdvanced();
  if (checkRelease && current.releaseRevision !== expected.releaseRevision) throw releaseAdvanced();
}

export function isTeamStreamReference(value) {
  return typeof value === "string" && value.length > 0 && value.length <= 512 && value.trim() === value && !CONTROL_CHARACTER.test(value);
}

function normalizePostIdentity(input) {
  if (!TEAM_STREAM_POST_ID.test(typeof input.id === "string" ? input.id : "")) {
    throw new TeamStreamError("A valid post ID is required.");
  }
  if (input.seasonId !== null && !isTeamStreamReference(input.seasonId)) {
    throw new TeamStreamError("A valid Bulletin Board season is required.");
  }
  return { id: input.id.toLowerCase(), seasonId: input.seasonId };
}

function normalizePostReleaseRevision(releaseRevision) {
  const revision = releaseRevision ?? null;
  if (revision !== null && (typeof revision !== "string" || !RELEASE_REVISION.test(revision))) {
    throw new TeamStreamError("A valid player release is required.");
  }
  return revision;
}

function normalizePostEditIdentity(input) {
  if (typeof input.editId !== "string" || !TEAM_STREAM_POST_ID.test(input.editId) ||
      !Number.isSafeInteger(input.expectedRevision) || input.expectedRevision < 0 || input.expectedRevision >= Number.MAX_SAFE_INTEGER) {
    throw new TeamStreamError("A valid Bulletin Board edit and revision are required.");
  }
  return { editId: input.editId.toLowerCase(), expectedRevision: input.expectedRevision };
}

function normalizePostEvent(input) {
  const event = normalizeTeamStreamEvent(input);
  const practiceId = event?.details.practiceId;
  if (practiceId !== undefined && !isTeamStreamReference(practiceId)) {
    throw new TeamStreamError("Choose a valid published practice.", 422, "stream_invalid_reference");
  }
  return event;
}

export const TEAM_STREAM_EVENT_EDIT_ACTIONS = new Set([
  "event-update", "event-cancel", "event-postpone", "event-reschedule", "event-remove",
]);

export function normalizeTeamStreamEventEdit(input) {
  if (input.poll !== undefined) throw pollIsLocked();
  rejectTeamStreamAudienceEdit(input);
  const identity = { ...normalizePostIdentity(input), ...normalizePostEditIdentity(input) };
  const releaseRevision = normalizePostReleaseRevision(input.releaseRevision);
  if (["event-cancel", "event-postpone", "event-remove"].includes(input.action)) {
    if (input.event != null || input.eventNotes !== undefined) {
      throw new TeamStreamError("Change the event status separately from its details.", 400, "stream_invalid_event");
    }
    return { ...identity, action: input.action, releaseRevision, event: null };
  }
  const event = normalizePostEvent(input.event);
  if (!event) throw new TeamStreamError("Choose the updated event details.", 400, "stream_invalid_event");
  const result = { ...identity, action: input.action, releaseRevision, event };
  if (input.eventNotes === undefined) return result;
  const { body = null, bodyFormat } = input.eventNotes || {};
  if (typeof body !== "string" || body.length > 2000 || /[\u0000\uD800-\uDFFF]/u.test(body)) {
    throw new TeamStreamError("Enter up to 2,000 valid characters.");
  }
  const notes = body.trim() ? body : "";
  return { ...result, eventNotes: { body: notes, bodyFormat: normalizeTeamStreamBodyFormat(bodyFormat, notes) ?? [] } };
}

function invalidPostAttachment(message = "Choose a valid photo or PDF attachment.") {
  return new TeamStreamError(message, 422, "stream_invalid_attachment");
}

function normalizePostAttachments(attachments) {
  if (attachments === undefined) return undefined;
  if (!Array.isArray(attachments) || attachments.length > MAX_ATTACHED_FILES) {
    throw invalidPostAttachment("Attach up to four photos or PDFs.");
  }
  const seen = new Set();
  return attachments.map((attachment) => {
    const { id, sourcePostId } = attachment ?? {};
    if (typeof id !== "string" || !TEAM_STREAM_POST_ID.test(id) ||
        (sourcePostId !== undefined && (typeof sourcePostId !== "string" || !TEAM_STREAM_POST_ID.test(sourcePostId)))) {
      throw invalidPostAttachment();
    }
    const normalized = id.toLowerCase();
    if (seen.has(normalized)) throw invalidPostAttachment("Attach each photo or PDF once.");
    seen.add(normalized);
    return { id: normalized, ...(sourcePostId === undefined ? {} : { sourcePostId: sourcePostId.toLowerCase() }) };
  });
}

// Every post writer is fenced to an authorized staff actor. Staff may read
// all published posts in their active season, including roster-group posts.
export const TEAM_STREAM_ATTACHMENT_SOURCE_FENCE = `NOT EXISTS (
  SELECT 1 FROM json_each(?) requested
  WHERE NOT EXISTS (
    SELECT 1 FROM team_stream_posts source, json_each(source.attachments_json) attached
    WHERE source.team_id = ? AND source.season_id IS ?
      AND source.id = json_extract(requested.value, '$.sourcePostId')
      AND source.withdrawn_at IS NULL AND source.post_to_bulletin = 1
      AND json_extract(attached.value, '$.id') = json_extract(requested.value, '$.id')
  )
)`;

export function teamStreamAttachmentSourceFenceBinds(teamId, seasonId, refs = []) {
  return [JSON.stringify(refs.filter(({ sourcePostId }) => sourcePostId)), teamId, seasonId];
}

export async function assertTeamStreamAttachmentSourceFence(db, teamId, seasonId, refs) {
  if (!refs?.some(({ sourcePostId }) => sourcePostId)) return;
  const row = await db.prepare(`SELECT ${TEAM_STREAM_ATTACHMENT_SOURCE_FENCE} AS valid`)
    .bind(...teamStreamAttachmentSourceFenceBinds(teamId, seasonId, refs)).first();
  if (!row?.valid) throw teamStreamAttachmentUnavailable();
}

export function normalizeTeamStreamPost(input, { edit = false } = {}) {
  if (edit && input.poll !== undefined) throw pollIsLocked();
  if (edit) rejectTeamStreamAudienceEdit(input);
  const audience = normalizeTeamStreamAudience(input.audience);
  const identity = normalizePostIdentity(input);
  if (input.notifyTeam !== undefined && typeof input.notifyTeam !== "boolean") {
    throw new TeamStreamError("Choose whether to notify the team.");
  }
  const { requiresAcknowledgment } = input;
  if (requiresAcknowledgment !== undefined && typeof requiresAcknowledgment !== "boolean") {
    throw new TeamStreamError("Choose whether to require a read confirmation.");
  }

  const event = edit && input.event === undefined ? undefined : normalizePostEvent(input.event);
  const { postToBulletin } = input;
  if (postToBulletin !== undefined && (typeof postToBulletin !== "boolean" || edit || !event || input.action === "schedule")) {
    throw new TeamStreamError("Choose whether to post this new event to Bulletin Board.", 400, "stream_invalid_event");
  }
  const tutorials = edit && input.tutorials === undefined ? undefined : normalizeTeamStreamTutorials(input.tutorials, isTeamStreamReference);
  const attachments = normalizePostAttachments(input.attachments);
  const playReview = normalizeTeamStreamPlayReview(input.playReview, isTeamStreamReference);
  const poll = normalizeTeamStreamPoll(input.poll);
  assertTeamStreamAudienceFeatures(audience, { poll, playReview, requiresAcknowledgment });
  const practiceId = event?.details.practiceId;
  let body = input.body === undefined && (event || edit || tutorials?.length || attachments?.length || playReview || poll) ? "" : input.body;
  if (typeof body !== "string" || body.length > 2000 || /[\u0000\uD800-\uDFFF]/u.test(body)) {
    throw new TeamStreamError("Enter up to 2,000 valid characters.");
  }
  if ((event || tutorials?.length || attachments?.length || playReview || poll) && !body.trim()) body = "";
  const bodyFormat = normalizeTeamStreamBodyFormat(input.bodyFormat, body);
  const requestedPlays = input.playIds ?? [];
  if (!Array.isArray(requestedPlays) || requestedPlays.length > MAX_ATTACHED_PLAYS || !requestedPlays.every(isTeamStreamReference)) {
    throw new TeamStreamError("Attach up to eight released plays.");
  }
  const playIds = [...new Set(requestedPlays)];
  if (!edit && !body.trim() && !playIds.length && !event && !tutorials.length && !attachments?.length && !playReview && !poll) {
    throw new TeamStreamError("Enter a post, add an attachment, or add an event, play review, or poll.");
  }

  const requestedMentions = input.mentions ?? [];
  if (!Array.isArray(requestedMentions) || requestedMentions.length > MAX_MENTIONS) {
    throw new TeamStreamError("Include up to twelve play or practice mentions.");
  }
  let previousEnd = 0;
  const mentions = requestedMentions.map((mention) => {
    if (!mention || !["play", "practice"].includes(mention.kind) || !isTeamStreamReference(mention.id) ||
        !Number.isInteger(mention.start) || !Number.isInteger(mention.end) || mention.start < previousEnd ||
        mention.end <= mention.start + 1 || mention.end > body.length || body[mention.start] !== "@") {
      throw new TeamStreamError("A play or practice mention is invalid. Select it again.", 422, "stream_invalid_reference");
    }
    previousEnd = mention.end;
    return { kind: mention.kind, id: mention.id, start: mention.start, end: mention.end };
  });

  const hasReferences = Boolean(playIds.length || mentions.length || practiceId || tutorials?.length || playReview?.practiceId);
  const releaseRevision = normalizePostReleaseRevision(input.releaseRevision);
  const post = { ...identity, releaseRevision, body, bodyFormat, playIds, mentions, event, tutorials, playReview, poll, hasReferences, requiresAcknowledgment,
    notifyTeam: postToBulletin !== false && audience?.kind !== "staff" && Boolean(input.notifyTeam),
    ...normalizeTeamStreamTags(input, body, mentions, { allowMissingRevision: edit }), ...(audience ? { audience } : {}),
    ...(attachments?.length || (edit && attachments) ? { attachments } : {}) };
  if (postToBulletin === false) {
    if (playIds.length || mentions.length || tutorials.length || attachments?.length || playReview || poll || requiresAcknowledgment || post.tags.length) {
      throw new TeamStreamError("To include Bulletin Board attachments, tags, or responses, choose Post to Bulletin Board.", 400, "stream_invalid_event");
    }
    post.postToBulletin = false;
  }
  if (!edit) return post;
  return { ...post, ...normalizePostEditIdentity(input) };
}

export function playLabel(play) {
  return [play.formation, play.play].filter(Boolean).join(" ") || play.basePlay || "Released play";
}

function collectReleasedCatalog(release) {
  const plays = new Map();
  const practices = new Map();
  if (!release) return { plays, practices };

  const media = new Set(release.media.diagramMediaIds);
  const versions = new Map(release.media.diagrams.map((diagram) => [diagram.mediaId, diagram.version]));
  for (const play of release.playbook || []) {
    if (!play || play.isSeparator || !isTeamStreamReference(play.mediaId) || !media.has(play.mediaId)) continue;
    const id = play.mediaId;
    plays.set(id, { id, label: playLabel(play), type: play.type || "", diagramVersion: versions.get(id) || null, play });
  }
  for (const practice of release.scripts || []) {
    if (!practice?.playerVisible || !isTeamStreamReference(practice.id) || !Array.isArray(practice.plays)) continue;
    // Preserve the released personnel variant and call order from the packet.
    const calls = practice.plays.filter((play) => play && !play.isSeparator && plays.has(play.mediaId));
    if (calls.length) practices.set(practice.id, {
      id: practice.id, label: practice.name || "Released practice", date: practice.date || "", playCount: calls.length, plays: calls,
    });
  }
  return { plays, practices };
}

export async function readReleasedTeamStreamCatalog(env, teamId, scope) {
  if (!scope.releaseRevision) {
    await assertTeamStreamScope(env.DB, teamId, scope, true);
    return collectReleasedCatalog(null);
  }
  let snapshot;
  try {
    snapshot = await readCanonicalPlayerReleaseWithPointer(env, teamId);
  } catch (error) {
    console.warn("[team stream] player release unavailable", error);
    throw new TeamStreamError("The released play catalog could not be checked. Try again.", 503, "stream_unavailable");
  }
  await assertTeamStreamScope(env.DB, teamId, scope, true);
  if (!snapshot) throw new TeamStreamError("The released play catalog is unavailable.", 503, "stream_unavailable");
  if (snapshot.pointer.seasonId !== scope.seasonId) throw seasonAdvanced();
  if (snapshot.pointer.playerReleaseRevision !== scope.releaseRevision) throw releaseAdvanced();
  return collectReleasedCatalog(snapshot.release);
}

function playCard(play) {
  return { id: play.id, label: play.label, type: play.type, diagramVersion: play.diagramVersion };
}

export function searchTeamStreamCatalog(catalog, query) {
  const needle = String(query || "").trim().slice(0, 200).toLowerCase();
  const matches = (...parts) => parts.join(" ").toLowerCase().includes(needle);
  return {
    plays: Array.from(catalog.plays.values()).filter(({ label, type }) => matches(label, type)).slice(0, 30).map(playCard),
    practices: Array.from(catalog.practices.values()).filter(({ label, date }) => matches(label, date)).slice(0, 20)
      .map(({ id, label, date, playCount }) => ({ id, label, date, playCount })),
  };
}

export function resolveTeamStreamShare(catalog, { playIds, practiceId }) {
  if (practiceId !== undefined) {
    if (playIds !== undefined || !isTeamStreamReference(practiceId)) {
      throw new TeamStreamError("Choose a saved practice to share.");
    }
    const practice = catalog.practices.get(practiceId);
    if (!practice) return { practice: null, plays: [], unavailableCount: 0 };
    return {
      practice: { id: practice.id, label: practice.label, playCount: practice.playCount },
      plays: practice.plays.map((call) => ({
        ...playCard(catalog.plays.get(call.mediaId)), label: playLabel(call),
      })),
      unavailableCount: 0,
    };
  }
  if (!Array.isArray(playIds) || !playIds.length || playIds.length > MAX_SHARE_CANDIDATES ||
      !playIds.every(isTeamStreamReference)) {
    throw new TeamStreamError("Choose plays from the playbook or a saved collection.");
  }
  const ids = [...new Set(playIds)];
  const plays = ids.map((id) => catalog.plays.get(id)).filter(Boolean).map(playCard);
  return { practice: null, plays, unavailableCount: ids.length - plays.length };
}

function mentionTarget(catalog, mention) {
  return (mention.kind === "play" ? catalog.plays : catalog.practices).get(mention.id);
}

function validateReferences(input, catalog) {
  const unknownPlay = input.playIds.some((id) => !catalog.plays.has(id));
  const practiceId = input.event?.details.practiceId;
  const unknownPractice = practiceId && !catalog.practices.has(practiceId);
  const unknownMention = input.mentions.some((mention) => {
    const target = mentionTarget(catalog, mention);
    return !target || input.body.slice(mention.start, mention.end) !== `@${target.label}`;
  });
  if (unknownPlay || unknownMention || unknownPractice) {
    throw new TeamStreamError("A play or practice has changed. Select it from the current player release.", 422, "stream_invalid_reference");
  }
}

function decodePost(row) {
  const event = row.event_json ? JSON.parse(row.event_json) : null;
  const playReview = row.play_review_json ? JSON.parse(row.play_review_json) : null;
  const poll = row.poll_json ? JSON.parse(row.poll_json) : null;
  return { ...row, body: event?.headlineOnly || row.tutorial_only || row.attachment_only || playReview?.reviewOnly || poll?.pollOnly ? "" : row.body,
    attachments: JSON.parse(row.attachments_json || "[]"),
    event, playReview, poll, bodyFormat: row.body_format_json ? JSON.parse(row.body_format_json) : [],
    requiresAcknowledgment: Boolean(row.requires_acknowledgment),
    playIds: JSON.parse(row.play_ids_json), mentions: JSON.parse(row.mentions_json), tutorials: JSON.parse(row.tutorials_json || "[]") };
}

function sameEvent(first, second) {
  return JSON.stringify(first?.details ?? null) === JSON.stringify(second?.details ?? null);
}

function postBodyStorage({ body, event, tutorials, attachments = [], playIds, playReview, poll }) {
  // The original table requires a body when a post has no attached plays.
  // The API keeps that storage placeholder separate from the author's text.
  const headlineOnly = Boolean(event && !body.trim());
  const tutorialOnly = Boolean(!event && tutorials.length && !body.trim());
  const reviewOnly = Boolean(playReview?.practiceId && !event && !tutorials.length && !playIds.length && !body.trim());
  const pollOnly = Boolean(poll && !headlineOnly && !tutorialOnly && !reviewOnly && !playIds.length && !body.trim());
  const attachmentOnly = Boolean(attachments.length && !headlineOnly && !tutorialOnly && !reviewOnly && !pollOnly && !playIds.length && !body.trim());
  const reviewJson = playReview ? JSON.stringify({ ...playReview, ...(reviewOnly ? { reviewOnly: true } : {}) }) : null;
  const pollJson = poll ? JSON.stringify({ ...pollRequest(poll), ...(pollOnly ? { pollOnly: true } : {}) }) : null;
  const storedBody = headlineOnly ? event.details.title : tutorialOnly ? TUTORIAL_ONLY_BODY
    : reviewOnly ? PLAY_REVIEW_ONLY_BODY : pollOnly ? poll.question : attachmentOnly ? "Post with attachments" : body;
  return { storedBody, reviewJson, pollJson, eventJson: event ? JSON.stringify({ ...event, headlineOnly }) : null, tutorialOnly, attachmentOnly };
}

function canonicalPostContent({ body, bodyFormat, playIds, mentions, tags, event, tutorials, attachments }) {
  const bind = ({ kind, id, start, end }) => [kind, id, start, end];
  return [body, playIds, mentions.map(bind), tags.map(bind), ...(event ? [event.details] : []),
    ...(tutorials?.length ? [["tutorials", tutorials.map(({ uid, playId }) => [uid, playId])]] : []),
    ...(bodyFormat?.length ? [["body-format", bodyFormat]] : []),
    ...(attachments?.length ? [["attachments", attachments.map(({ id, sourcePostId }) => [id, sourcePostId ?? null])]] : [])];
}

function publishPostDigest(post, notifyTeam) {
  return sha256Hex(JSON.stringify([canonicalPostContent(post), notifyTeam,
    ...(post.post_to_bulletin === 0 || post.postToBulletin === false ? ["calendar-only"] : []),
    ...(post.requiresAcknowledgment ? ["require-acknowledgment"] : []),
    ...(post.playReview ? [["play-review", playReviewRequest(post.playReview)]] : []),
    ...(post.poll ? [["poll", pollRequest(post.poll)]] : []),
    ...(post.audience ? [["audience", post.audience.kind, post.audience.groupIds, post.audience.revision]] : [])]));
}

// Server-side publication and edit bookkeeping can read without a viewer.
const POST_AUDIENCE_FILTER = `(? = 1 OR ${teamStreamPlayerAudienceSql("audience_json", "?")})`;

function postAudienceBinds(session) {
  return [Number(session?.role !== "player"), session?.d1UserId || null];
}

export async function readTeamStreamPost(db, teamId, seasonId, id, session, { includeCalendar = false, includeWithdrawn = false } = {}) {
  const row = await db.prepare(`SELECT * FROM team_stream_posts
    WHERE team_id = ? AND season_id IS ? AND id = ? ${includeWithdrawn ? "" : "AND withdrawn_at IS NULL"}
      ${includeCalendar ? "" : "AND post_to_bulletin = 1"} AND ${POST_AUDIENCE_FILTER}`)
    .bind(teamId, seasonId, id, ...postAudienceBinds(session)).first();
  return row ? decodePost(row) : null;
}

const EVENT_DATE_SQL = "json_extract(post.event_json, '$.details.date')";
const EVENT_TIME_SQL = "COALESCE(json_extract(post.event_json, '$.details.startTime'), '')";
const FEED_FILTER_SQL = {
  all: "",
  saved: "",
  announcements: "AND post.event_json IS NULL AND post.play_review_json IS NULL",
  events: "AND post.event_json IS NOT NULL",
  reviews: "AND post.play_review_json IS NOT NULL",
  questions: `AND EXISTS (SELECT 1 FROM team_stream_messages message
    WHERE message.team_id = post.team_id AND message.post_id = post.id AND message.parent_id IS NULL
      AND message.kind = 'question' AND message.moderation_status = 'approved')`,
  upcoming: `AND post.event_json IS NOT NULL AND COALESCE(json_extract(post.event_json, '$.status'), 'scheduled') = 'scheduled'
    AND CASE WHEN ${EVENT_TIME_SQL} = ''
      THEN COALESCE(NULLIF(json_extract(post.event_json, '$.details.endDate'), ''), ${EVENT_DATE_SQL}) >= ?
      ELSE COALESCE(json_extract(post.event_json, '$.endsAt'), json_extract(post.event_json, '$.startsAt')) > ? END`,
};

export function parseTeamStreamFeedFilter(value) {
  if (value === null) return "all";
  if (!Object.hasOwn(FEED_FILTER_SQL, value)) {
    throw new TeamStreamError("Choose a valid Bulletin Board filter.", 400, "stream_invalid_filter");
  }
  return value;
}

export async function listTeamStreamPosts(db, session, scope, before, filter = "all") {
  const { teamId } = session;
  const { seasonId } = scope;
  const upcoming = filter === "upcoming";
  const saved = filter === "saved";
  const now = upcoming ? Date.now() : 0;
  // All-day events are calendar dates, so keep them through the team's local
  // day. Timed events and deadlines use their recorded absolute end instant.
  const filterValues = upcoming ? [teamStreamLocalDate(now, scope.timeZone), now] : [];
  const cursorSql = upcoming ? `(${EVENT_DATE_SQL}, ${EVENT_TIME_SQL}, post.id) > (?, ?, ?)`
    : saved ? "(bookmark.saved_at, post.id) < (?, ?)" : "(post.created_at, post.id) < (?, ?)";
  const bounds = !before ? [] : upcoming ? [before.date, before.time, before.id] : [saved ? before.savedAt : before.createdAt, before.id];
  const orderSql = upcoming ? `${EVENT_DATE_SQL}, ${EVENT_TIME_SQL}, post.id`
    : saved ? "saved_at DESC, post.id DESC" : "post.created_at DESC, post.id DESC";
  const audience = postAudienceBinds(session);
  const bookmarkJoin = saved ? `JOIN team_stream_saved_posts bookmark
    ON bookmark.team_id = post.team_id AND bookmark.post_id = post.id AND bookmark.actor_key = ?` : "";
  const { results = [] } = await db.prepare(`WITH page AS (
    SELECT post.*${saved ? ", bookmark.saved_at" : ""} FROM team_stream_posts post ${bookmarkJoin}
    WHERE post.team_id = ? AND post.season_id IS ? AND post.withdrawn_at IS NULL
      AND post.post_to_bulletin = 1 AND ${POST_AUDIENCE_FILTER} ${FEED_FILTER_SQL[filter]}
    ${before ? `AND ${cursorSql}` : ""} ORDER BY ${orderSql} LIMIT ?
  )
    SELECT post.*, visibility.feed_visibility_revision
    FROM (SELECT COALESCE(SUM(visibility_revision), 0) AS feed_visibility_revision FROM team_stream_posts
      WHERE team_id = ? AND season_id IS ? AND post_to_bulletin = 1 AND ${POST_AUDIENCE_FILTER}) visibility
    LEFT JOIN page post ON 1 ORDER BY ${orderSql}`)
    .bind(...(saved ? [teamStreamAuthorKey(session)] : []), teamId, seasonId, ...audience,
      ...filterValues, ...bounds, PAGE_SIZE + 1, teamId, seasonId, ...audience).all();
  // Keep the visibility revision even after the final matching post leaves a view.
  const posts = results.slice(0, PAGE_SIZE).filter(({ id }) => id !== null).map(decodePost);
  const last = posts.at(-1);
  const nextCursor = results.length <= PAGE_SIZE ? null : upcoming
    ? `${last.event.details.date}|${last.event.details.startTime}|${last.id}`
    : saved ? `saved:${last.saved_at}:${last.id}` : `${last.created_at}:${last.id}`;
  return { posts, nextCursor,
    feedVisibilityRevision: posts.length || filter !== "all" ? results[0]?.feed_visibility_revision ?? null : null };
}

export async function listWithdrawnTeamStreamPosts(db, session, scope, before) {
  if (!canPublishTeamStream(session)) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
  const { teamId } = session;
  const bounds = before ? [before.createdAt, before.id] : [];
  const { results = [] } = await db.prepare(`SELECT id, author_name, body, event_json, withdrawn_at, visibility_revision
    FROM team_stream_posts WHERE team_id = ? AND season_id IS ? AND withdrawn_at IS NOT NULL AND post_to_bulletin = 1
      AND (? = 1 OR author_key = ?) ${before ? "AND (withdrawn_at, id) < (?, ?)" : ""}
    ORDER BY withdrawn_at DESC, id DESC LIMIT ?`)
    .bind(teamId, scope.seasonId, Number(session.role === "admin"), teamStreamAuthorKey(session), ...bounds, PAGE_SIZE + 1).all();
  await assertTeamStreamScope(db, teamId, scope, false);
  const rows = results.slice(0, PAGE_SIZE);
  const posts = rows.map(({ id, author_name, body, event_json, withdrawn_at, visibility_revision }) => ({
    id, authorName: author_name, text: (event_json ? JSON.parse(event_json)?.details?.title : null) || body,
    withdrawnAt: withdrawn_at, visibilityRevision: visibility_revision, hasEvent: Boolean(event_json),
  }));
  const last = rows.at(-1);
  return { posts, nextCursor: last && results.length > PAGE_SIZE ? `${last.withdrawn_at}:${last.id}` : null };
}

export async function setTeamStreamVisibility(db, session, scope, id, { action, visibilityRevision }) {
  if (!canPublishTeamStream(session)) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
  if (!["withdraw", "restore"].includes(action) || !Number.isSafeInteger(visibilityRevision) ||
      visibilityRevision < 0 || visibilityRevision >= Number.MAX_SAFE_INTEGER) {
    throw new TeamStreamError("Choose a current Bulletin Board post and try again.", 422, "stream_invalid_visibility");
  }
  const { teamId } = session;
  const { seasonId } = scope;
  const withdraw = action === "withdraw";
  const changed = await db.prepare(`UPDATE team_stream_posts
    SET withdrawn_at = ${withdraw ? "unixepoch()" : "NULL"}, visibility_revision = visibility_revision + 1
    WHERE team_id = ? AND season_id IS ? AND id = ? AND visibility_revision = ?
      AND post_to_bulletin = 1
      AND withdrawn_at IS ${withdraw ? "" : "NOT "}NULL
      AND (? = 1 OR author_key = ?)
      AND season_id IS (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
      AND ${TEAM_STREAM_PUBLISHER_FENCE}
    RETURNING withdrawn_at, visibility_revision`)
    .bind(teamId, seasonId, id, visibilityRevision, Number(session.role === "admin"), teamStreamAuthorKey(session), teamId,
      ...teamStreamPublisherFenceBinds(session)).first();
  await assertTeamStreamScope(db, teamId, scope, false);
  let row = changed;
  if (!row) {
    row = await db.prepare(`SELECT author_key, withdrawn_at, visibility_revision FROM team_stream_posts
      WHERE team_id = ? AND season_id IS ? AND id = ? AND post_to_bulletin = 1`).bind(teamId, seasonId, id).first();
    if (!row) throw postEditUnavailable();
    if (!canManageTeamStreamVisibility(session, row)) {
      throw new TeamStreamError("Only the author or a team administrator can change this post’s visibility.", 403, "stream_visibility_denied");
    }
    if (row.visibility_revision !== visibilityRevision + 1 || (row.withdrawn_at !== null) !== withdraw) {
      throw new TeamStreamError("This post’s visibility changed. Refresh the Bulletin Board and try again.", 409, "stream_visibility_changed");
    }
  }
  return { postId: id, withdrawnAt: row.withdrawn_at, visibilityRevision: row.visibility_revision };
}

export async function readTeamStreamPin(db, teamId, seasonId) {
  const row = await db.prepare(`SELECT pin.revision AS pin_revision, post.* FROM team_stream_pins pin
    LEFT JOIN team_stream_posts post ON post.team_id = pin.team_id AND post.id = pin.post_id AND post.season_id IS pin.season_id
      AND post.withdrawn_at IS NULL AND post.post_to_bulletin = 1 AND post.audience_json IS NULL
    WHERE pin.team_id = ? AND pin.season_id IS ?`).bind(teamId, seasonId).first();
  return { pinnedPost: row?.id ? decodePost(row) : null, pinRevision: row?.pin_revision || 0 };
}

export async function setTeamStreamPin(db, session, scope, postId, { pinned, pinRevision }) {
  if (!canPublishTeamStream(session)) throw new TeamStreamError("Coach publishing access is required.", 403, "stream_publish_denied");
  if (typeof pinned !== "boolean" || !Number.isSafeInteger(pinRevision) || pinRevision < 0 || pinRevision >= Number.MAX_SAFE_INTEGER) {
    throw new TeamStreamError("A valid Bulletin Board pin is required.");
  }
  const { teamId } = session;
  const { seasonId } = scope;
  const target = pinned ? postId : null;
  // The revision survives clearing the board so a delayed request cannot
  // replace a newer decision, even after another coach removed the pin.
  const changed = await db.prepare(`INSERT INTO team_stream_pins (team_id, season_id, post_id, revision)
    SELECT post.team_id, post.season_id, ?, ?
    FROM team_stream_posts post LEFT JOIN team_stream_pins current_pin
      ON current_pin.team_id = post.team_id AND current_pin.season_id IS post.season_id
    WHERE post.team_id = ? AND post.season_id IS ? AND post.id = ? AND post.withdrawn_at IS NULL
      AND post.post_to_bulletin = 1 AND post.audience_json IS NULL
      AND post.season_id IS (SELECT season_id FROM team_seasons WHERE team_id = post.team_id AND archived_at IS NULL)
      AND COALESCE(current_pin.revision, 0) = ?
      AND current_pin.post_id IS NOT ? AND (? = 1 OR current_pin.post_id = post.id)
      AND ${TEAM_STREAM_PUBLISHER_FENCE}
    ON CONFLICT(team_id) DO UPDATE SET season_id = excluded.season_id, post_id = excluded.post_id, revision = excluded.revision
    RETURNING post_id AS pinnedPostId, revision AS pinRevision`)
    .bind(target, pinRevision + 1, teamId, seasonId, postId, pinRevision, target, Number(pinned), ...teamStreamPublisherFenceBinds(session)).first();
  await assertTeamStreamScope(db, teamId, scope, false);
  if (changed) return changed;

  const current = await readTeamStreamPin(db, teamId, seasonId);
  const pinnedPostId = current.pinnedPost?.id || null;
  if (target === pinnedPostId && (pinned || current.pinRevision > 0)) return { pinnedPostId, pinRevision: current.pinRevision };
  throw new TeamStreamError("This pin changed. Check the current post and try again.", 409, "stream_pin_changed");
}

export async function validateTeamStreamPostForPublication(env, session, scope, input) {
  const { teamId } = session;
  if (scope.seasonId !== input.seasonId) throw seasonAdvanced();
  assertTeamStreamAudienceFeatures(input.audience, input);
  let catalog = null;
  if (input.hasReferences) {
    validateTeamStreamReleaseSelection(scope, input.releaseRevision);
    catalog = await readReleasedTeamStreamCatalog(env, teamId, scope);
    validateReferences(input, catalog);
  }
  const playReview = resolveTeamStreamPlayReview(input.playReview, input.playIds, null, catalog, 0);
  const directory = input.audience?.kind === "groups" && input.tags.length
    ? readTeamStreamTagDirectory(env, teamId, scope) : undefined;
  const [selection, tutorials, audience, attachments] = await Promise.all([
    validateTeamStreamTags(env, teamId, scope, input, directory),
    validateTeamStreamTutorials(env.DB, teamId, input.tutorials, catalog),
    validateTeamStreamAudience(env, teamId, scope, input.audience, directory),
    resolveTeamStreamAttachments(env.DB, session, scope, input.attachments ?? []),
  ]);
  return { catalog, playReview, selection, tutorials, audience, attachments };
}

export async function publishTeamStreamPost(env, session, teamId, scope, input, { scheduleRevision = null } = {}) {
  const authorKey = teamStreamAuthorKey(session);
  const plays = JSON.stringify(input.playIds);
  const mentions = JSON.stringify(input.mentions);
  const requiresAcknowledgment = Boolean(input.requiresAcknowledgment);
  const verifyReplay = async (post) => {
    if (post?.author_key === authorKey && post.publish_digest) {
      const digest = await publishPostDigest(input, input.notifyTeam);
      if (post.publish_digest === digest) return { post, catalog: null };
    } else if (post?.author_key === authorKey && post.body === input.body && post.play_ids_json === plays &&
        (post.post_to_bulletin !== 0) === (input.postToBulletin !== false) &&
        !post.audience_json && !input.audience && !post.attachments.length && !input.attachments?.length &&
        post.mentions_json === mentions && sameEvent(post.event, input.event) && teamStreamTutorialsMatch(post.tutorials, input.tutorials) &&
        JSON.stringify(post.bodyFormat) === JSON.stringify(input.bodyFormat ?? []) &&
        Boolean(post.notify_team) === input.notifyTeam && post.requiresAcknowledgment === requiresAcknowledgment &&
        JSON.stringify(playReviewRequest(post.playReview)) === JSON.stringify(playReviewRequest(input.playReview)) &&
        JSON.stringify(pollRequest(post.poll)) === JSON.stringify(pollRequest(input.poll)) &&
        teamStreamTagsMatch(post.tags_json, input.tags)) {
      return { post, catalog: null };
    }
    throw new TeamStreamError("This post ID is unavailable. Start a new post to send different content.", 409, "stream_id_conflict");
  };

  if (scope.seasonId !== input.seasonId) throw seasonAdvanced();
  const original = await readTeamStreamPost(env.DB, teamId, scope.seasonId, input.id, null, { includeCalendar: true });
  if (original) return verifyReplay(original);
  const { catalog, playReview, selection, tutorials, audience, attachments } = await validateTeamStreamPostForPublication(env, session, scope, input);
  const { storedBody, eventJson, tutorialOnly, attachmentOnly, reviewJson, pollJson } = postBodyStorage({ ...input, playReview, attachments });
  const audienceJson = audience.snapshot ? JSON.stringify(audience.snapshot) : null;
  const publishDigest = audience.snapshot || attachments.length ? await publishPostDigest(input, input.notifyTeam) : null;

  // Fence the committed season and the exact release used to authorize links.
  // A managed coach's grant can also change while R2 is reading the release.
  const authorName = String(session.label || "Coach").trim().slice(0, 160) || "Coach";
  const now = Math.floor(Date.now() / 1000);
  const seasonId = scope.seasonId;
  const scheduleFence = scheduleRevision === null
    ? "NOT EXISTS (SELECT 1 FROM team_stream_scheduled_posts WHERE team_id = ? AND id = ?)"
    : `EXISTS (SELECT 1 FROM team_stream_scheduled_posts
        WHERE team_id = ? AND id = ? AND author_user_id = ? AND revision = ?
          AND status = 'scheduled' AND publish_at <= unixepoch())`;
  const scheduleBinds = scheduleRevision === null ? [teamId, input.id] : [teamId, input.id, session.d1UserId, scheduleRevision];
  const result = await env.DB.prepare(`INSERT INTO team_stream_posts
    (team_id, season_id, id, author_key, author_name, body, play_ids_json, mentions_json, created_at, notify_team,
      tags_json, tag_recipients_json, event_json, tutorials_json, tutorial_only, requires_acknowledgment, play_review_json, poll_json, body_format_json,
      audience_json, publish_digest, post_to_bulletin, attachments_json, attachment_only)
    SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
    WHERE ? IS (SELECT season_id FROM team_seasons WHERE team_id = ? AND archived_at IS NULL)
      AND (? = 0 OR ? IS (SELECT player_release_revision FROM team_player_release_current WHERE team_id = ?))
      AND ${TEAM_STREAM_PUBLISHER_FENCE}
      AND ${TEAM_STREAM_TAG_FENCE}
      AND ${TEAM_STREAM_TAG_FENCE}
      AND ${TEAM_STREAM_TUTORIAL_FENCE}
      AND ${TEAM_STREAM_ATTACHMENT_SOURCE_FENCE}
      AND COALESCE(? > unixepoch(), 1)
      AND ${scheduleFence}
    ON CONFLICT(team_id, id) DO NOTHING
    RETURNING *`)
    .bind(teamId, seasonId, input.id, authorKey, authorName, storedBody, plays, mentions, now, Number(input.notifyTeam),
      JSON.stringify(selection.tags), JSON.stringify(selection.recipients.map(({ id }) => id)), eventJson,
      JSON.stringify(tutorials), Number(tutorialOnly), Number(requiresAcknowledgment), reviewJson, pollJson,
      input.bodyFormat?.length ? JSON.stringify(input.bodyFormat) : null, audienceJson, publishDigest,
      Number(input.postToBulletin !== false), JSON.stringify(attachments), Number(attachmentOnly), seasonId, teamId,
      Number(input.hasReferences), scope.releaseRevision, teamId, ...teamStreamPublisherFenceBinds(session),
      ...teamStreamTagFenceBinds(teamId, selection), ...teamStreamTagFenceBinds(teamId, audience),
      ...teamStreamTutorialFenceBinds(teamId, tutorials), ...teamStreamAttachmentSourceFenceBinds(teamId, seasonId, input.attachments),
      input.poll?.closesAt ?? null,
      ...scheduleBinds).first();
  if (result) return { post: decodePost(result), catalog, inserted: true };

  await assertTeamStreamScope(env.DB, teamId, scope, input.hasReferences);
  const concurrent = await readTeamStreamPost(env.DB, teamId, seasonId, input.id, null, { includeCalendar: true });
  if (concurrent) return verifyReplay(concurrent);
  const reserved = await env.DB.prepare("SELECT 1 FROM team_stream_posts WHERE team_id = ? AND id = ?")
    .bind(teamId, input.id).first();
  if (reserved) return verifyReplay(null);
  const scheduled = await env.DB.prepare(`SELECT status, revision, publish_at > unixepoch() AS in_future
    FROM team_stream_scheduled_posts WHERE team_id = ? AND id = ?`).bind(teamId, input.id).first();
  if (scheduleRevision !== null && (!scheduled || scheduled.status !== "scheduled" || scheduled.revision !== scheduleRevision || scheduled.in_future)) {
    throw new TeamStreamError("This scheduled post has changed. Reopen the schedule and try again.", 409, "stream_schedule_changed");
  }
  if (scheduleRevision === null && scheduled) return verifyReplay(null);
  if (input.poll) {
    const { now } = await env.DB.prepare("SELECT unixepoch() AS now").bind().first();
    if (input.poll.closesAt <= now) throw pollClosesInPast();
  }
  await assertTeamStreamTagFence(env.DB, teamId, selection);
  await assertTeamStreamTagFence(env.DB, teamId, audience, teamStreamAudienceChanged);
  await assertTeamStreamTutorialFence(env.DB, teamId, tutorials);
  await assertTeamStreamAttachmentSourceFence(env.DB, teamId, seasonId, input.attachments);
  throw new TeamStreamError("Your team publishing access changed.", 403, "stream_publish_denied");
}

function retainedBindings(original, originalBody, requested, requestedBody) {
  // Match each prior bound token once, even when text around it shifts.
  const key = ({ kind, id, start, end }, body) => JSON.stringify([kind, id, body.slice(start, end)]);
  const saved = new Map();
  for (const binding of original) {
    const token = key(binding, originalBody);
    if (!saved.has(token)) saved.set(token, []);
    saved.get(token).push(binding);
  }
  return requested.map((binding) => saved.get(key(binding, requestedBody))?.pop() || null);
}

function editConflict() {
  return new TeamStreamError("This post was updated while you were editing. Review the latest post before saving.", 409, "stream_edit_conflict");
}

function editIdConflict() {
  return new TeamStreamError("This edit ID was already used for different changes.", 409, "stream_id_conflict");
}

function postEditUnavailable() {
  return new TeamStreamError("This Bulletin Board post or its link is unavailable.", 404, "stream_post_unavailable");
}

async function findPostEditReceipt(db, teamId, postId, editId) {
  return db.prepare(`SELECT input_digest, revision FROM team_stream_post_edit_receipts
    WHERE team_id = ? AND post_id = ? AND operation_id = ?`).bind(teamId, postId, editId).first();
}

async function readPostEditTarget(db, session, scope, input, { includeCalendar = false, includeWithdrawn = false } = {}) {
  if (scope.seasonId !== input.seasonId) throw seasonAdvanced();
  const original = await readTeamStreamPost(db, session.teamId, scope.seasonId, input.id, session, { includeCalendar, includeWithdrawn });
  if (!original) throw postEditUnavailable();
  if (!canEditTeamStreamPost(session, original)) {
    throw new TeamStreamError("Only the author can edit this Bulletin Board post.", 403, "stream_edit_denied");
  }
  return original;
}

async function replayPostEdit(db, teamId, scope, id, receipt, { includeCalendar = false, includeWithdrawn = false } = {}) {
  await assertTeamStreamScope(db, teamId, scope, false);
  const post = await readTeamStreamPost(db, teamId, scope.seasonId, id, null, { includeCalendar, includeWithdrawn });
  if (!post) throw postEditUnavailable();
  return { post, catalog: null, appliedRevision: receipt.revision };
}

function postEditFenceBinds(session, scope, input, original, validateRelease) {
  const { teamId } = session;
  return [teamId, scope.seasonId, input.id, original.author_key, input.expectedRevision, teamId, Number(validateRelease),
    scope.releaseRevision, teamId, ...teamStreamPublisherFenceBinds(session)];
}

async function postEditAfterWriteMiss(db, teamId, scope, input, validateRelease, replay, { includeCalendar = false, includeWithdrawn = false } = {}) {
  await assertTeamStreamScope(db, teamId, scope, false);
  const concurrent = await findPostEditReceipt(db, teamId, input.id, input.editId);
  if (concurrent) return replay(concurrent);
  const latest = await readTeamStreamPost(db, teamId, scope.seasonId, input.id, null, { includeCalendar, includeWithdrawn });
  if (!latest) throw postEditUnavailable();
  if (latest.revision !== input.expectedRevision) throw editConflict();
  if (validateRelease) await assertTeamStreamScope(db, teamId, scope, true);
  return null;
}

export async function editTeamStreamPost(env, session, scope, input) {
  const { teamId } = session;
  const { DB: db } = env;
  const original = await readPostEditTarget(db, session, scope, input);
  const requestedEvent = input.event;
  const requestedTutorials = input.tutorials;
  const requestedAttachments = input.attachments;
  const requestedReview = input.playReview;
  assertTeamStreamAudienceFeatures(formatTeamStreamAudience(original.audience_json), {
    poll: original.poll, playReview: requestedReview === undefined ? original.playReview : requestedReview,
    requiresAcknowledgment: input.requiresAcknowledgment ?? original.requiresAcknowledgment,
  });
  input = { ...input, event: original.event, body: original.event && !input.body.trim() ? "" : input.body };
  const editDigestForEvent = (event) => sha256Hex(JSON.stringify([input.expectedRevision,
    canonicalPostContent({ ...input, event, tutorials: requestedTutorials }), input.notifyTeam,
    ...(requestedTutorials?.length === 0 ? ["clear-tutorials"] : []),
    ...(requestedAttachments?.length === 0 ? ["clear-attachments"] : []),
    ...(input.bodyFormat?.length === 0 ? ["clear-body-format"] : []),
    ...(input.requiresAcknowledgment === undefined ? [] : [["requires-acknowledgment", input.requiresAcknowledgment]]),
    ...(requestedReview === undefined ? [] : [["play-review", playReviewRequest(requestedReview)]])]));
  const inputDigest = await editDigestForEvent(requestedEvent);
  const replay = async (receipt) => {
    if (receipt.input_digest !== inputDigest) {
      // Before events could move, a note edit's receipt included the original
      // immutable event even when the author omitted it from the request.
      const legacyEvent = original.event?.initialDetails ? { details: original.event.initialDetails } : original.event;
      if (requestedEvent !== undefined || !legacyEvent || receipt.input_digest !== await editDigestForEvent(legacyEvent)) {
        throw editIdConflict();
      }
    }
    return replayPostEdit(db, teamId, scope, input.id, receipt);
  };
  const receipt = await findPostEditReceipt(db, teamId, input.id, input.editId);
  if (receipt) return replay(receipt);
  if (original.revision !== input.expectedRevision) throw editConflict();
  if (requestedEvent !== undefined && !sameEvent(original.event, requestedEvent)) {
    throw new TeamStreamError("Edit the event separately from the post.", 422, "stream_event_locked");
  }
  input.tutorials = requestedTutorials ?? original.tutorials;
  const reviewRequest = requestedReview === undefined ? original.playReview : requestedReview;
  const attachmentsRequested = requestedAttachments ?? original.attachments;
  if (!input.body.trim() && (input.tutorials.length || attachmentsRequested.length || reviewRequest || original.poll)) input.body = "";
  if (!input.body.trim() && !input.playIds.length && !input.event && !input.tutorials.length &&
      !attachmentsRequested.length && !reviewRequest && !original.poll) {
    throw new TeamStreamError("Enter a post or add an attachment.");
  }
  const bodyFormat = input.body.trim()
    ? input.bodyFormat ?? retainTeamStreamBodyFormat(original.body, input.body, original.bodyFormat) : [];
  const inputContent = canonicalPostContent({ ...input, bodyFormat, attachments: attachmentsRequested.map(({ id }) => ({ id })) });

  const originalTags = JSON.parse(original.tags_json || "[]");
  const originalContent = canonicalPostContent({ ...original, tags: originalTags });
  const publishDigest = original.publish_digest || await publishPostDigest({ ...original, tags: originalTags }, Boolean(original.notify_team));
  const newPlays = input.playIds.filter((id) => !original.playIds.includes(id));
  const oldMentions = retainedBindings(original.mentions, original.body, input.mentions, input.body);
  const newMentions = input.mentions.filter((_, index) => !oldMentions[index]);
  const oldTags = retainedBindings(originalTags, original.body, input.tags, input.body);
  const newTags = input.tags.filter((_, index) => !oldTags[index]);
  const oldTutorials = input.tutorials.map((tutorial) => original.tutorials.find((prior) => sameTeamStreamTutorial(prior, tutorial)));
  const newTutorials = input.tutorials.filter((_, index) => !oldTutorials[index]);
  const newReviewSource = Boolean(reviewRequest && (!original.playReview || reviewRequest.practiceId !== original.playReview.practiceId));
  const validateRelease = Boolean(newPlays.length || newMentions.length || newTutorials.length || newReviewSource);
  let catalog = null;
  if (validateRelease) {
    validateTeamStreamReleaseSelection(scope, input.releaseRevision);
    catalog = await readReleasedTeamStreamCatalog(env, teamId, scope);
    validateReferences({ ...input, playIds: newPlays, mentions: newMentions, event: null }, catalog);
  }
  const playReview = resolveTeamStreamPlayReview(reviewRequest, input.playIds, original.playReview, catalog, original.revision + 1);
  if (newTags.length && !input.tagsRevision) throw teamStreamTagsChanged();
  const priorFiles = new Map(original.attachments.map((file) => [file.id, file]));
  const newAttachments = attachmentsRequested.filter(({ id }) => !priorFiles.has(id));
  const [selection, selectedTutorials, selectedAttachments] = await Promise.all([
    validateTeamStreamTags(env, teamId, scope, { ...input, tags: newTags }),
    validateTeamStreamTutorials(db, teamId, newTutorials, catalog),
    resolveTeamStreamAttachments(db, session, scope, newAttachments),
  ]);
  const files = new Map(selectedAttachments.map((file) => [file.id, file]));
  const attachments = attachmentsRequested.map(({ id }) => priorFiles.get(id) ?? files.get(id));
  let selectedIndex = 0;
  const tags = input.tags.map((tag, index) => oldTags[index]
    ? { ...tag, label: oldTags[index].label } : selection.tags[selectedIndex++]);
  let tutorialIndex = 0;
  const tutorials = oldTutorials.map((tutorial) => tutorial ?? selectedTutorials[tutorialIndex++]);
  const requiresAcknowledgment = input.requiresAcknowledgment ?? original.requiresAcknowledgment;
  const notifyTeam = input.notifyTeam && (requiresAcknowledgment !== original.requiresAcknowledgment ||
    JSON.stringify(playReviewRequest(playReview)) !== JSON.stringify(playReviewRequest(original.playReview)) ||
    JSON.stringify(inputContent) !== JSON.stringify(originalContent));

  // The post, retry receipt and optional correction marker change together.
  // Keep the publish-time audience snapshot on previously queued alerts.
  const { storedBody, eventJson, tutorialOnly, attachmentOnly, reviewJson, pollJson } = postBodyStorage({
    ...input, playReview, poll: original.poll, attachments,
  });
  const changed = await db.prepare(`UPDATE team_stream_posts
    SET body = ?, play_ids_json = ?, mentions_json = ?, tags_json = ?, event_json = ?, tutorials_json = ?, tutorial_only = ?, edited_at = ?,
        revision = revision + 1, edit_operation_id = ?, edit_digest = ?, edit_notify_team = ?, publish_digest = ?, requires_acknowledgment = ?,
        play_review_json = ?, poll_json = ?, body_format_json = ?, attachments_json = ?, attachment_only = ?
    WHERE ${POST_EDIT_FENCE}
      AND ${TEAM_STREAM_TAG_FENCE}
      AND ${TEAM_STREAM_TUTORIAL_FENCE}
      AND ${TEAM_STREAM_ATTACHMENT_SOURCE_FENCE}
    RETURNING *`)
    .bind(storedBody, JSON.stringify(input.playIds), JSON.stringify(input.mentions), JSON.stringify(tags), eventJson,
      JSON.stringify(tutorials), Number(tutorialOnly), Math.floor(Date.now() / 1000),
      input.editId, inputDigest, Number(notifyTeam), publishDigest, Number(requiresAcknowledgment), reviewJson, pollJson,
      bodyFormat.length ? JSON.stringify(bodyFormat) : null, JSON.stringify(attachments), Number(attachmentOnly),
      ...postEditFenceBinds(session, scope, input, original, validateRelease),
      ...teamStreamTagFenceBinds(teamId, selection), ...teamStreamTutorialFenceBinds(teamId, newTutorials),
      ...teamStreamAttachmentSourceFenceBinds(teamId, scope.seasonId, newAttachments)).first();
  if (changed) return { post: decodePost(changed), catalog, appliedRevision: changed.revision };

  const concurrent = await postEditAfterWriteMiss(db, teamId, scope, input, validateRelease, replay);
  if (concurrent) return concurrent;
  await assertTeamStreamTagFence(db, teamId, selection);
  await assertTeamStreamTutorialFence(db, teamId, newTutorials);
  await assertTeamStreamAttachmentSourceFence(db, teamId, scope.seasonId, newAttachments);
  throw new TeamStreamError("Your team publishing access changed.", 403, "stream_publish_denied");
}

export async function editTeamStreamEvent(env, session, scope, input) {
  const { teamId } = session;
  const { DB: db } = env;
  const remove = input.action === "event-remove";
  const calendarScope = { includeCalendar: true, includeWithdrawn: remove };
  const original = await readPostEditTarget(db, session, scope, input, calendarScope);
  const { eventNotes } = input;
  if (eventNotes && original.post_to_bulletin !== 0) {
    throw new TeamStreamError("Edit the Bulletin Board post to change these instructions.", 400, "stream_invalid_event");
  }

  const inputDigest = await sha256Hex(JSON.stringify([input.action, input.expectedRevision, input.event?.details ?? null,
    ...(eventNotes ? [eventNotes] : [])]));
  const replay = (receipt) => {
    if (receipt.input_digest !== inputDigest) throw editIdConflict();
    return replayPostEdit(db, teamId, scope, input.id, receipt, calendarScope);
  };
  const receipt = await findPostEditReceipt(db, teamId, input.id, input.editId);
  if (receipt) return replay(receipt);
  if (original.withdrawn_at !== null) throw postEditUnavailable();
  if (original.revision !== input.expectedRevision) throw editConflict();
  if (!original.event) throw new TeamStreamError("This Bulletin Board post has no event to change.", 422, "stream_event_required");
  const { sequence, status } = teamStreamEventLifecycle(original.event);
  if (!remove && status === "canceled") {
    throw new TeamStreamError("This event has already been canceled.", 409, "stream_event_canceled");
  }

  const cancel = input.action === "event-cancel";
  const postpone = input.action === "event-postpone";
  const reschedule = input.action === "event-reschedule";
  const changedStart = input.event && (input.event.details.date !== original.event.details.date ||
    input.event.details.startTime !== original.event.details.startTime);
  if ((reschedule && !changedStart) || (status === "postponed" && input.event && !reschedule)) {
    throw new TeamStreamError("Choose a different date or start time to reschedule.", 422, "stream_invalid_event");
  }
  if (postpone && status === "postponed") {
    throw new TeamStreamError("This event is already postponed.", 409, "stream_invalid_event");
  }
  const detailsChanged = cancel || postpone || reschedule || !sameEvent(original.event, input.event);
  const practiceId = input.event?.details.practiceId;
  const validateRelease = Boolean(practiceId && practiceId !== original.event.details.practiceId);
  let catalog = null;
  if (validateRelease) {
    validateTeamStreamReleaseSelection(scope, input.releaseRevision);
    catalog = await readReleasedTeamStreamCatalog(env, teamId, scope);
    validateReferences({ playIds: [], mentions: [], event: input.event }, catalog);
  }

  const now = Math.floor(Date.now() / 1000);
  const history = original.event.history ?? [];
  if (reschedule) {
    const digest = await sha256Hex(JSON.stringify([original.id, input.editId]));
    const id = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-${digest.slice(12, 16)}-${digest.slice(16, 20)}-${digest.slice(20, 32)}`;
    const { details, startsAt, endsAt } = original.event;
    history.push({ id, details, startsAt, endsAt, sequence: sequence + 1, status: "rescheduled", changedAt: now });
  }
  const keepPost = original.post_to_bulletin !== 0 && Boolean(original.body.trim() || original.playIds.length ||
    original.tutorials.length || original.attachments.length || original.playReview || original.poll);
  const withdraw = remove && !keepPost;
  const event = remove && !withdraw ? null : remove || !detailsChanged ? original.event : { ...(input.event ?? original.event),
    ...(history.length ? { history } : {}),
    initialDetails: original.event.initialDetails ?? original.event.details,
    sequence: sequence + 1, status: cancel ? "canceled" : postpone ? "postponed" : "scheduled", changedAt: now };
  const { storedBody, eventJson, tutorialOnly, attachmentOnly, reviewJson, pollJson } = postBodyStorage({
    ...original, body: eventNotes?.body ?? original.body, event,
  });
  const bodyFormatJson = !eventNotes ? original.body_format_json
    : eventNotes.bodyFormat.length ? JSON.stringify(eventNotes.bodyFormat) : null;
  const publishDigest = original.publish_digest || await publishPostDigest(
    { ...original, tags: JSON.parse(original.tags_json || "[]") }, Boolean(original.notify_team));
  const changed = await db.prepare(`UPDATE team_stream_posts
    SET body = ?, body_format_json = ?, event_json = ?, edited_at = ?, revision = revision + 1,
        edit_operation_id = ?, edit_digest = ?, edit_notify_team = ?, publish_digest = ?,
        withdrawn_at = CASE WHEN ? THEN ? ELSE withdrawn_at END, visibility_revision = visibility_revision + ?,
        tutorial_only = ?, attachment_only = ?, play_review_json = ?, poll_json = ?
    WHERE ${POST_EDIT_FENCE} RETURNING *`)
    .bind(storedBody, bodyFormatJson, eventJson, now, input.editId, inputDigest,
      Number(!remove && detailsChanged && original.post_to_bulletin !== 0), publishDigest,
      Number(withdraw), now, Number(withdraw), Number(tutorialOnly), Number(attachmentOnly), reviewJson, pollJson,
      ...postEditFenceBinds(session, scope, input, original, validateRelease)).first();
  if (changed) return { post: decodePost(changed), catalog, appliedRevision: changed.revision };

  const concurrent = await postEditAfterWriteMiss(db, teamId, scope, input, validateRelease, replay, calendarScope);
  if (concurrent) return concurrent;
  throw new TeamStreamError("Your team publishing access changed.", 403, "stream_publish_denied");
}

export function teamStreamPostHasReferences(post) {
  return Boolean(post.playIds.length || post.mentions.length || post.event?.details.practiceId || post.tutorials.length || post.playReview);
}

export function formatTeamStreamPost(post, catalog, session, tutorialRows) {
  const event = post.event?.details;
  const audience = formatTeamStreamAudience(post.audience_json);
  return {
    id: post.id,
    authorName: post.author_name,
    body: post.body,
    ...(post.bodyFormat?.length ? { bodyFormat: post.bodyFormat } : {}),
    ...(post.attachments?.length ? { attachments: post.attachments } : {}),
    createdAt: post.created_at,
    revision: post.revision ?? 0,
    editedAt: post.edited_at ?? null,
    canEdit: canEditTeamStreamPost(session, post),
    ...(post.post_to_bulletin === 0 ? { postToBulletin: false } : {}),
    ...(post.post_to_bulletin !== 0 && canManageTeamStreamVisibility(session, post) ? { visibilityRevision: post.visibility_revision } : {}),
    ...(audience ? { audience } : {}),
    ...(post.requiresAcknowledgment ? { requiresAcknowledgment: true } : {}),
    ...(post.playReview ? { playReview: formatTeamStreamPlayReview(post.playReview, catalog, playLabel) } : {}),
    ...(event ? { event: { ...event, ...teamStreamEventLifecycle(post.event),
      ...(post.event.history?.length ? { previousDates: post.event.history.map(({ details }) => ({
        date: details.date, startTime: details.startTime,
      })) } : {}),
      ...(event.practiceId ? { practiceAvailable: catalog.practices.has(event.practiceId) } : {}) } } : {}),
    ...(post.tutorials.length ? { tutorials: formatTeamStreamTutorials(post.tutorials, catalog, tutorialRows) } : {}),
    tags: publicTeamStreamTags(post.tags_json),
    plays: post.playIds.map((id) => {
      const play = catalog.plays.get(id);
      return play ? { ...playCard(play), available: true } : { id, label: "Play unavailable", type: "", diagramVersion: null, available: false };
    }),
    mentions: post.mentions.map((mention) => {
      const target = mentionTarget(catalog, mention);
      return { ...mention, label: target?.label || (mention.kind === "play" ? "Play unavailable" : "Practice unavailable"), available: Boolean(target) };
    }),
  };
}

export function teamStreamPresentation(post, catalog, playId, practiceId) {
  if (practiceId) {
    const attached = post.event?.details.practiceId === practiceId || post.mentions.some((mention) => mention.kind === "practice" && mention.id === practiceId);
    if (!attached) return null;
    const practice = catalog.practices.get(practiceId);
    return practice ? { title: practice.label, plays: practice.plays, startIndex: 0 } : null;
  }

  const references = playId
    ? [...new Set([...post.playIds, ...post.mentions.filter(({ kind }) => kind === "play").map(({ id }) => id)])]
    : post.playIds;
  const playable = references.map((id) => catalog.plays.get(id)).filter(Boolean);
  const startIndex = playId ? playable.findIndex(({ id }) => id === playId) : 0;
  if (!playable.length || startIndex < 0) return null;
  return { title: playId ? playable[startIndex].label : "Bulletin Board plays", plays: playable.map(({ play }) => play), startIndex };
}
