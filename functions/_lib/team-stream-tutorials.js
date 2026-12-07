import { TeamStreamError } from "./team-stream-errors.js";

const TUTORIAL_PICKER_LIMIT = 20;
const MAX_TUTORIAL_ATTACHMENTS = 3;
export const TUTORIAL_ONLY_BODY = "Tutorial video";
export const TEAM_STREAM_TUTORIAL_FENCE = `NOT EXISTS (
  SELECT 1 FROM json_each(?) picked WHERE NOT EXISTS (
    SELECT 1 FROM team_tutorial_videos v WHERE v.team_id = ? AND v.status = 'ready'
      AND v.stream_uid = json_extract(picked.value, '$.uid') AND v.media_id = json_extract(picked.value, '$.playId')
  )
)`;

export function isTeamStreamTutorialUid(uid) {
  return typeof uid === "string" && /^[A-Za-z0-9_-]{1,128}$/.test(uid);
}

function invalidTutorial() {
  return new TeamStreamError("A tutorial video is unavailable. Select a ready tutorial from the current player release.", 422, "stream_invalid_tutorial");
}

export function normalizeTeamStreamTutorials(input, isReference) {
  if (input === undefined) return [];
  if (!Array.isArray(input) || input.length > MAX_TUTORIAL_ATTACHMENTS ||
      !input.every((tutorial) => tutorial && isTeamStreamTutorialUid(tutorial.uid) && isReference(tutorial.playId)) ||
      new Set(input.map(({ uid }) => uid)).size !== input.length) {
    throw new TeamStreamError("Choose up to three different published tutorial videos.", 422, "stream_invalid_tutorial");
  }
  return input.map(({ uid, playId }) => ({ uid, playId }));
}

export function sameTeamStreamTutorial(first, second) {
  return first.uid === second.uid && first.playId === second.playId;
}

export function teamStreamTutorialsMatch(first, second) {
  return first.length === second.length && first.every((tutorial, index) => sameTeamStreamTutorial(tutorial, second[index]));
}

export function teamStreamTutorialFenceBinds(teamId, tutorials) {
  return [JSON.stringify(tutorials), teamId];
}

export async function assertTeamStreamTutorialFence(db, teamId, tutorials) {
  if (!tutorials.length) return;
  const row = await db.prepare(`SELECT ${TEAM_STREAM_TUTORIAL_FENCE} AS valid`)
    .bind(...teamStreamTutorialFenceBinds(teamId, tutorials)).first();
  if (!row?.valid) throw invalidTutorial();
}

export async function readReadyTeamStreamTutorials(db, teamId, tutorials) {
  if (!tutorials.length) return new Map();
  const ids = [...new Set(tutorials.map(({ uid }) => uid))];
  const { results = [] } = await db.prepare(`SELECT stream_uid, media_id, label FROM team_tutorial_videos
    WHERE team_id = ? AND status = 'ready' AND stream_uid IN (SELECT value FROM json_each(?))`)
    .bind(teamId, JSON.stringify(ids)).all();
  return new Map(results.map((row) => [row.stream_uid, row]));
}

export async function validateTeamStreamTutorials(db, teamId, tutorials, catalog) {
  const rows = await readReadyTeamStreamTutorials(db, teamId, tutorials);
  return tutorials.map(({ uid, playId }) => {
    const row = rows.get(uid);
    const play = catalog?.plays.get(playId);
    if (row?.media_id !== playId || !play) throw invalidTutorial();
    return { uid, playId, label: row.label || "Tutorial video", playLabel: play.label };
  });
}

export function formatTeamStreamTutorials(tutorials, catalog, rows) {
  return tutorials.map(({ uid, playId, label, playLabel }) => ({
    uid, playId, label, playLabel, available: rows?.get(uid)?.media_id === playId && Boolean(catalog?.plays.has(playId)),
  }));
}

export async function searchTeamStreamTutorials(db, teamId, catalog, query) {
  if (!catalog.plays.size) return [];
  const match = String(query ?? "").trim().slice(0, 120).toLowerCase();
  const { results = [] } = await db.prepare(`SELECT stream_uid, media_id, label FROM team_tutorial_videos
    WHERE team_id = ? AND status = 'ready' ORDER BY created_at DESC, stream_uid`)
    .bind(teamId).all();
  const tutorials = [];
  for (const row of results) {
    const play = catalog.plays.get(row.media_id);
    if (!play || !isTeamStreamTutorialUid(row.stream_uid) ||
        (match && !play.label.toLowerCase().includes(match) && !row.label.toLowerCase().includes(match))) continue;
    tutorials.push({ uid: row.stream_uid, playId: row.media_id, label: row.label || "Tutorial video", playLabel: play.label, available: true });
    if (tutorials.length >= TUTORIAL_PICKER_LIMIT) break;
  }
  return tutorials;
}
