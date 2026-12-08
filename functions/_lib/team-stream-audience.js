import { TeamStreamError } from "./team-stream-errors.js";
import { readTeamStreamTagDirectory } from "./team-stream-tags.js";

const MAX_AUDIENCE_GROUPS = 12;
const MAX_AUDIENCE_PLAYERS = 500;
// The roster accepts up to 120 Unicode code points in a group ID.
const MAX_GROUP_ID_LENGTH = 240;
const ROSTER_REVISION = /^[a-f0-9]{64}$/;

export function teamStreamAudienceChanged() {
  return new TeamStreamError("The roster changed. Review who can see this post before sending.", 409, "stream_audience_changed");
}

function invalidAudience(message) {
  return new TeamStreamError(message, 422, "stream_invalid_audience");
}

export function normalizeTeamStreamAudience(value) {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw invalidAudience("Choose who can see this post.");
  }
  if (value.kind === "team" || value.kind === "staff") {
    if (value.groupIds !== undefined || value.revision !== undefined) throw invalidAudience("Choose one post audience.");
    return value.kind === "staff" ? { kind: "staff" } : undefined;
  }
  if (value.kind !== "groups" || !Array.isArray(value.groupIds) || !value.groupIds.length ||
      value.groupIds.length > MAX_AUDIENCE_GROUPS ||
      value.groupIds.some((id) => typeof id !== "string" || !id || id.length > MAX_GROUP_ID_LENGTH || id.trim() !== id)) {
    throw invalidAudience("Choose up to twelve roster groups.");
  }
  if (typeof value.revision !== "string" || !ROSTER_REVISION.test(value.revision)) throw teamStreamAudienceChanged();
  return { kind: "groups", groupIds: [...new Set(value.groupIds)].sort(), revision: value.revision };
}

export function assertTeamStreamAudienceFeatures(audience, { poll, playReview, requiresAcknowledgment }) {
  if (audience?.kind === "staff" && (poll || playReview || requiresAcknowledgment)) {
    throw invalidAudience("Choose a player audience for polls, play reviews, or read confirmations.");
  }
}

export function rejectTeamStreamAudienceEdit(input) {
  if (input.audience !== undefined) throw invalidAudience("The audience is fixed after publishing.");
}

export async function validateTeamStreamAudience(env, teamId, scope, audience, directoryPromise) {
  if (audience?.kind !== "groups") return { snapshot: audience ?? null, workspaceRevision: null, recipients: [] };
  const directory = await (directoryPromise ?? readTeamStreamTagDirectory(env, teamId, scope));
  if (directory.tagsRevision !== audience.revision) throw teamStreamAudienceChanged();
  const groups = [];
  const playerIds = new Set();
  for (const id of audience.groupIds) {
    const group = directory.groups.get(id);
    if (!group) throw invalidAudience("A roster group is no longer available. Choose the audience again.");
    groups.push({ id: group.id, label: group.label });
    for (const playerId of group.memberIds) playerIds.add(playerId);
  }
  if (!playerIds.size || playerIds.size > MAX_AUDIENCE_PLAYERS) {
    throw invalidAudience("Choose groups with between one and 500 active player accounts.");
  }
  const snapshot = { kind: "groups", groups, playerIds: [...playerIds].sort() };
  const recipients = snapshot.playerIds.map((id) => ({ id, accountEmail: directory.players.get(id).accountEmail }));
  return { snapshot, workspaceRevision: directory.workspaceRevision, recipients };
}

export function formatTeamStreamAudience(audienceJson) {
  if (!audienceJson) return undefined;
  const { kind, groups } = JSON.parse(audienceJson);
  return kind === "groups" ? { kind, groups } : { kind };
}

// Both expressions come from the calling query, never from request values.
export function teamStreamPlayerAudienceSql(audienceExpression, userIdExpression) {
  return `(${audienceExpression} IS NULL OR (
    json_extract(${audienceExpression}, '$.kind') = 'groups' AND EXISTS (
      SELECT 1 FROM json_each(${audienceExpression}, '$.playerIds') audience_player
      WHERE audience_player.type = 'text' AND audience_player.value = ${userIdExpression}
    )
  ))`;
}
