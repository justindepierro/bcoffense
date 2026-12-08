import { TeamStreamError } from "./team-stream-errors.js";
import { readCurrentWorkspaceRevision, sha256Hex } from "./workspace-revisions.js";

const MAX_TAGS = 12;
const MAX_TAG_RECIPIENTS = 500;
const MAX_WORKSPACE_BYTES = 25 * 1024 * 1024;
const WORKSPACE_REVISION = /^[a-f0-9]{64}$/;
const PLAYER_ID = /^[a-zA-Z0-9_-]{1,160}$/;
const GROUP_ID = /^[\p{L}\p{N}][\p{L}\p{M}\p{N}_.\/-]{0,119}$/u;
const FULL_ACCOUNT_EMAIL = /^[^@\s]+@[^@\s]+$/;
const GROUP_LABELS = new Map([
  ["receivers", "Receivers"], ["skill", "Skill"], ["qbs", "Quarterbacks"],
  ["runningbacks", "Running backs"], ["line", "Offensive line"],
]);
const RECEIVER_POSITIONS = new Set(["X", "Y", "Z", "WR", "TE", "SLOT"]);
const QUARTERBACK_POSITIONS = new Set(["Q", "QB"]);
const BACK_POSITIONS = new Set(["F", "H", "RB", "TB", "HB", "FB"]);
const LINE_POSITIONS = new Set(["LT", "LG", "C", "RG", "RT", "OL", "OG", "OT", "G", "T"]);

export function teamStreamTagsChanged() {
  return new TeamStreamError("The roster changed. Refresh the tags and review the recipients before sending.", 409, "stream_tags_changed");
}

function invalidTag() {
  return new TeamStreamError("A player or group tag is invalid. Choose it again.", 422, "stream_invalid_tag");
}

export function normalizeTeamStreamTags(input, body, otherRanges = [], { allowMissingRevision = false } = {}) {
  const requested = input.tags ?? [];
  if (!Array.isArray(requested) || requested.length > MAX_TAGS) {
    throw new TeamStreamError("Include up to twelve player and group tags.", 422, "stream_invalid_tag");
  }
  if (!requested.length) return { tags: [], tagsRevision: null };
  const tagsRevision = input.tagsRevision ?? null;
  if (!(allowMissingRevision && tagsRevision === null) &&
      (typeof tagsRevision !== "string" || !WORKSPACE_REVISION.test(tagsRevision))) throw teamStreamTagsChanged();
  let previousEnd = 0;
  const tags = requested.map((tag) => {
    if (!tag || !["player", "group"].includes(tag.kind)) throw invalidTag();
    const { kind, id, start, end } = tag;
    const marker = kind === "group" ? "#" : "@";
    const idPattern = kind === "group" ? GROUP_ID : PLAYER_ID;
    if (typeof id !== "string" || !idPattern.test(id) || !Number.isInteger(start) || !Number.isInteger(end) ||
        start < previousEnd || end <= start + 1 || end > body.length || body[start] !== marker ||
        otherRanges.some((other) => start < other.end && end > other.start)) throw invalidTag();
    previousEnd = end;
    return { kind, id, start, end };
  });
  return { tags, tagsRevision };
}

function visibleRosterName(value) {
  const name = typeof value === "string" ? value.trim() : "";
  return name && name.length <= 160 && !/[@\u0000-\u001f\u007f\uD800-\uDFFF]/u.test(name) ? name : "";
}

function rosterPosition(value) {
  const position = typeof value === "string" ? value.trim().toUpperCase() : "";
  return /^[A-Z0-9][A-Z0-9 -]{0,15}$/.test(position) ? position : "";
}

function rosterGroups(player, position) {
  const positions = [position, rosterPosition(player.secondaryPosition)].filter(Boolean);
  const group = typeof player.positionGroup === "string" ? player.positionGroup.trim().toLowerCase() : "";
  const receivers = positions.some((value) => RECEIVER_POSITIONS.has(value));
  const quarterbacks = positions.some((value) => QUARTERBACK_POSITIONS.has(value));
  const backs = positions.some((value) => BACK_POSITIONS.has(value));
  const linemen = positions.some((value) => LINE_POSITIONS.has(value));
  const tags = new Set();
  if (receivers) tags.add("receivers");
  if (quarterbacks) tags.add("qbs");
  if (backs) tags.add("runningbacks");
  if (group === "skill" || (group !== "linemen" && (receivers || quarterbacks || backs))) tags.add("skill");
  if (group === "linemen" || (group !== "skill" && linemen)) tags.add("line");
  const custom = Array.isArray(player.tags) ? player.tags : typeof player.tags === "string" ? player.tags.split(/[#\s,]+/) : [];
  for (const tag of custom) {
    const slug = typeof tag === "string" ? tag.trim().replace(/^#/, "").toLowerCase().normalize("NFC") : "";
    if (GROUP_ID.test(slug)) tags.add(slug);
  }
  return tags;
}

function linkedRosterByAccount(roster) {
  const byAccount = new Map();
  const rosterIds = new Map();
  for (const player of roster) {
    if (!player || typeof player.id !== "string" || !player.id.trim()) continue;
    rosterIds.set(player.id, (rosterIds.get(player.id) || 0) + 1);
    const account = player.accountUsername || player.username;
    const email = typeof account === "string" ? account.trim().toLowerCase() : "";
    if (!FULL_ACCOUNT_EMAIL.test(email)) continue;
    // Only persisted links count. Older ambiguous imports must be corrected in Team Settings.
    byAccount.set(email, byAccount.has(email) ? null : player);
  }
  for (const [email, player] of byAccount) {
    if (!player || rosterIds.get(player.id) !== 1 || player.active === false || player.active === 0 || !visibleRosterName(player.name)) {
      byAccount.delete(email);
    }
  }
  return byAccount;
}

async function readRosterWorkspace(env, teamId, scope) {
  try {
    const { pointer, metadata, payload } = await readCurrentWorkspaceRevision(env, env.CLIPS, teamId);
    if (!pointer) return { roster: [], workspaceRevision: null };
    if (pointer.seasonId !== scope.seasonId) {
      throw new TeamStreamError("The active season changed. Reopen Bulletin Board and try again.", 409, "stream_season_changed");
    }
    const { workspaceRevision } = pointer;
    if (!payload || !metadata?.size || metadata.size > MAX_WORKSPACE_BYTES || payload.size !== metadata.size ||
        metadata.revision !== workspaceRevision || metadata.checksum !== workspaceRevision) throw new Error("Invalid workspace metadata.");
    const contents = await payload.text();
    if (await sha256Hex(contents) !== workspaceRevision) throw new Error("Workspace checksum mismatch.");
    const workspace = JSON.parse(contents);
    if (!workspace || typeof workspace !== "object" || Array.isArray(workspace)) throw new Error("Invalid workspace.");
    const roster = typeof workspace.teamRoster === "string" ? JSON.parse(workspace.teamRoster) : workspace.teamRoster ?? [];
    if (!Array.isArray(roster)) throw new Error("Invalid team roster.");
    return { roster, workspaceRevision };
  } catch (error) {
    if (error instanceof TeamStreamError) throw error;
    throw new TeamStreamError("The team roster could not be checked. Try again.", 503, "stream_tags_unavailable");
  }
}

export async function readTeamStreamTagDirectory(env, teamId, scope) {
  const { roster, workspaceRevision } = await readRosterWorkspace(env, teamId, scope);
  const links = linkedRosterByAccount(roster);
  const players = new Map();
  const groups = new Map();
  if (links.size) {
    const { results = [] } = await env.DB.prepare(`WITH linked AS (
      SELECT id, email, status, COUNT(*) OVER (PARTITION BY LOWER(email)) AS account_count
      FROM users WHERE team_id = ? AND role = 'player'
        AND LOWER(email) IN (SELECT value FROM json_each(?))
    ) SELECT id, email FROM linked WHERE status = 'active' AND account_count = 1 ORDER BY id`)
      .bind(teamId, JSON.stringify([...links.keys()])).all();
    for (const row of results) {
      const player = links.get(row.email.toLowerCase());
      if (!player || !PLAYER_ID.test(row.id)) continue;
      const label = visibleRosterName(player.name);
      const position = rosterPosition(player.primaryPosition || player.position);
      const jersey = ["string", "number"].includes(typeof player.number) ? String(player.number).trim() : "";
      const number = /^\d{1,3}$/.test(jersey) ? jersey : "";
      players.set(row.id, { id: row.id, label, position, number, accountEmail: row.email, rosterId: player.id });
      for (const slug of rosterGroups(player, position)) {
        if (!groups.has(slug)) groups.set(slug, { id: slug, label: GROUP_LABELS.get(slug) || slug, memberIds: [] });
        groups.get(slug).memberIds.push(row.id);
      }
    }
  }
  // Use the effective roster to invalidate a tag preview. The workspace
  // revision separately fences the immutable roster used for the write.
  const tagsRevision = await sha256Hex(JSON.stringify([
    [...players.values()].map(({ id, rosterId, label, position, number }) => [id, rosterId, label, position, number]),
    [...groups.keys()].sort().map((id) => [id, groups.get(id).memberIds]),
  ]));
  return { workspaceRevision, tagsRevision, players, groups };
}

function publicTag(directory, kind, id) {
  if (kind === "player") {
    const player = directory.players.get(id);
    if (!player) return null;
    const { label, position, number } = player;
    return { kind, id, label, position, number };
  }
  if (kind !== "group") return null;
  const group = directory.groups.get(id);
  if (!group) return null;
  const { label, memberIds } = group;
  const memberLabels = memberIds.map((memberId) => directory.players.get(memberId).label).sort((a, b) => a.localeCompare(b));
  return { kind, id, label, memberLabels, memberCount: memberIds.length };
}

export function searchTeamStreamTags(directory, kind, query, selected = []) {
  if (selected.length) return selected.map((tag) => publicTag(directory, tag.kind, tag.id)).filter(Boolean);
  const needle = String(query || "").trim().toLowerCase().slice(0, 160);
  const matches = (entry) => [entry.label, entry.position, entry.number, entry.id].filter(Boolean).join(" ").toLowerCase().includes(needle);
  const players = !kind || kind === "player" ? [...directory.players.values()].filter(matches) : [];
  const groups = !kind || kind === "group" ? [...directory.groups.values()].filter(matches) : [];
  const byLabel = (a, b) => a.label.localeCompare(b.label) || a.id.localeCompare(b.id);
  return [...players.sort(byLabel).map(({ id }) => publicTag(directory, "player", id)),
    ...groups.sort(byLabel).map(({ id }) => publicTag(directory, "group", id))];
}

export async function validateTeamStreamTags(env, teamId, scope, { tags, tagsRevision, body }, directoryPromise) {
  if (!tags.length) return { tags, workspaceRevision: null, recipients: [] };
  const directory = await (directoryPromise ?? readTeamStreamTagDirectory(env, teamId, scope));
  if (directory.tagsRevision !== tagsRevision) throw teamStreamTagsChanged();
  const recipients = new Map();
  const validatedTags = tags.map((tag) => {
    const entry = tag.kind === "player" ? directory.players.get(tag.id) : directory.groups.get(tag.id);
    if (!entry) throw invalidTag();
    const label = tag.kind === "player" ? `@${entry.label}` : `#${entry.id}`;
    if (body.slice(tag.start, tag.end) !== label) throw invalidTag();
    for (const id of tag.kind === "player" ? [tag.id] : entry.memberIds) {
      recipients.set(id, { id, accountEmail: directory.players.get(id).accountEmail });
    }
    return { ...tag, label: entry.label };
  });
  if (recipients.size > MAX_TAG_RECIPIENTS) {
    throw new TeamStreamError("These tags reach more than 500 players. Choose a smaller group.", 422, "stream_too_many_tag_recipients");
  }
  return { tags: validatedTags, workspaceRevision: directory.workspaceRevision, recipients: [...recipients.values()] };
}
