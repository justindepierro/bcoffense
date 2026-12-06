// Compact authorization data keyed by the immutable, committed release revision.

const MAX_PART_BYTES = 512 * 1024;
const REVISION = /^[a-f0-9]{64}$/;
const MEDIA_FIELDS = ["diagramMediaIds", "clipSigs"];
const CURRENT_REVISIONS = `
  FROM team_player_release_current AS current
  LEFT JOIN team_player_release_media_index AS media
    ON media.team_id = current.team_id AND media.release_revision = current.player_release_revision
  WHERE current.team_id = ?
`;

function currentReleasePointer(teamId, revision) {
  if (!REVISION.test(revision ?? "")) throw new Error("The player release revision is invalid.");
  return { teamId, playerReleaseRevision: revision };
}

function mediaIndexParts(media) {
  const encoder = new TextEncoder();
  const parts = [];
  for (const kind of MEDIA_FIELDS) {
    let ids = [];
    let bytes = 2; // JSON array brackets.
    for (const id of media[kind]) {
      const encoded = JSON.stringify(id);
      const size = encoder.encode(encoded).byteLength;
      if (bytes + size + (ids.length ? 1 : 0) > MAX_PART_BYTES) {
        parts.push({ kind, json: `[${ids.join(",")}]` });
        ids = [];
        bytes = 2;
      }
      bytes += size + (ids.length ? 1 : 0);
      ids.push(encoded);
    }
    parts.push({ kind, json: `[${ids.join(",")}]` });
  }
  return parts;
}

export function playerReleaseMediaIndexStatements(db, descriptor) {
  if (!descriptor.bytes) return [];
  let release;
  try {
    release = JSON.parse(new TextDecoder().decode(descriptor.bytes));
  } catch (_error) {
    return [];
  }
  if (release?.schema !== "bcoffense.player-release/v1" || release.release?.teamId !== descriptor.teamId) {
    return [];
  }
  if (!MEDIA_FIELDS.every((field) => Array.isArray(release.media?.[field]) &&
      release.media[field].every((id) => typeof id === "string" && id.length > 0 && id.length <= 512))) {
    throw new Error("The player release media index could not be built.");
  }

  const parts = mediaIndexParts(release.media);
  const innerRevision = REVISION.test(release.release.revision ?? "") ? release.release.revision : null;
  return parts.map(({ kind, json }, part) => db.prepare(`
    INSERT INTO team_player_release_media_index
      (team_id, release_revision, part, part_count, kind, ids_json, content_hash, inner_revision)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(team_id, release_revision, part) DO UPDATE SET content_hash = excluded.content_hash
    WHERE excluded.part = 0 AND excluded.content_hash IS NOT NULL
      AND team_player_release_media_index.content_hash IS NULL
  `).bind(
    descriptor.teamId, descriptor.revision, part, parts.length, kind, json,
    part === 0 ? descriptor.contentHash ?? null : null, part === 0 ? innerRevision : null,
  ));
}

export async function readCurrentPlayerMediaMembership(env, teamId, kind, identifier) {
  if (!env?.DB?.prepare) throw new Error("The player release media database is unavailable.");
  const field = kind === "clip" ? "clipSigs" : "diagramMediaIds";
  const id = String(identifier ?? "").trim().slice(0, kind === "clip" ? 400 : 512);
  const row = await env.DB.prepare(`
    SELECT current.player_release_revision,
           COUNT(media.part) AS actual_parts,
           MIN(media.part_count) AS min_parts,
           MAX(media.part_count) AS max_parts,
           COUNT(DISTINCT media.kind) AS kinds,
           MAX(CASE WHEN media.kind = ? THEN EXISTS (
             SELECT 1 FROM json_each(media.ids_json) AS item
             WHERE item.type = 'text' AND item.value = ?
           ) ELSE 0 END) AS allowed
    ${CURRENT_REVISIONS}
    GROUP BY current.player_release_revision
  `).bind(field, id, teamId).first();
  if (!row) return null;
  const pointer = currentReleasePointer(teamId, row.player_release_revision);
  if (row.actual_parts === 0) return { pointer, allowed: null };
  if (row.actual_parts !== row.min_parts || row.actual_parts !== row.max_parts || row.kinds !== MEDIA_FIELDS.length) {
    throw new Error("The player release media index is incomplete.");
  }
  return { pointer, allowed: Boolean(id) && row.allowed === 1 };
}

export async function readCurrentPlayerMediaIndex(env, teamId) {
  if (!env?.DB?.prepare) throw new Error("The player release media database is unavailable.");
  const result = await env.DB.prepare(`
    SELECT current.player_release_revision, media.part, media.part_count, media.kind, media.ids_json
    ${CURRENT_REVISIONS}
    ORDER BY media.part
  `).bind(teamId).all();
  if (result?.success === false || !Array.isArray(result?.results)) {
    throw new Error("The player release media index is unavailable.");
  }
  const rows = result.results;
  if (!rows.length) return null;
  const pointer = currentReleasePointer(teamId, rows[0].player_release_revision);
  // Releases written before indexing use their exact immutable body until a
  // subsequent publish creates an indexed revision.
  if (rows.length === 1 && rows[0].part == null) return { pointer, media: null };

  const media = { diagramMediaIds: [], clipSigs: [] };
  const fields = new Set();
  rows.forEach((row, part) => {
    if (row.part !== part || row.part_count !== rows.length ||
        row.player_release_revision !== pointer.playerReleaseRevision || !MEDIA_FIELDS.includes(row.kind)) {
      throw new Error("The player release media index is incomplete.");
    }
    const ids = JSON.parse(row.ids_json);
    if (!Array.isArray(ids) || ids.some((id) => typeof id !== "string" || !id || id.length > 512)) {
      throw new Error("The player release media index is invalid.");
    }
    fields.add(row.kind);
    media[row.kind].push(...ids);
  });
  if (fields.size !== MEDIA_FIELDS.length) throw new Error("The player release media index is incomplete.");
  return { pointer, media };
}
