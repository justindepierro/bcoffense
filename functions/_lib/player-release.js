// Server-side player release projection.
//
// The legacy `team-backup` object is deliberately broad because it was built
// as a browser recovery snapshot. Players must never receive that object. This
// module creates a narrow, explicit allow-list projection that is safe to keep
// on a player device and to use as the authority for media access.

import { readImageManifests } from "./image-media.js";
import { readCurrentPlayerReleaseRevision } from "./workspace-revisions.js";
import { mediaIdForPlay, stablePlaySourceId } from "./play-media-identity.js";

export const PLAYER_RELEASE_SCHEMA = "bcoffense.player-release/v1";

const MAX_SCRIPTS = 200;
const MAX_PLAYS = 5000;
const MAX_SIGNALS = 2000;
const MAX_PLAY_FIELD_CHARS = 4000;
const MAX_RELEASE_SETTING_DEPTH = 8;
const MAX_RELEASE_SETTING_KEYS = 500;
const MAX_RELEASE_SETTING_ARRAY_ITEMS = 1000;
export const MAX_PLAYER_RELEASE_BYTES = 8 * 1024 * 1024;

const PLAY_FIELDS = [
  "id",
  "playbookId",
  "sourcePlayId",
  "originalPlayId",
  "mediaId",
  "seasonMediaIsolated",
  "sourceIdentityKey",
  "sourceGamePlanKey",
  "type",
  "personnel",
  "formation",
  "formTag1",
  "formTag2",
  "under",
  "back",
  "shift",
  "motion",
  "protection",
  "lineCall",
  "play",
  "playTag1",
  "playTag2",
  "basePlay",
  "oneWord",
  "preferredSituation",
  "preferredDown",
  "preferredDistance",
  "preferredHash",
  "preferredFieldPosition",
  "tempo",
  "practiceFront",
  "practiceDefense",
  "practiceCoverage",
  "practiceBlitz",
  "practiceStunt",
  "keyPlayer1",
  "keyPlayer2",
  "keyPlayer3",
  "keyPlayerName1",
  "keyPlayerName2",
  "keyPlayerName3",
  "constraint1",
  "constraint2",
  "constraint3",
  "hitChart1",
  "hitChart2",
  "hitChart3",
  "deadVs",
  "opponent",
  "reps",
  "respNotes",
  "playerNotes",
  "respQ",
  "respQB",
  "respF",
  "respRB",
  "respT",
  "respH",
  "respZ",
  "respX",
  "respY",
  "respLT",
  "respLG",
  "respC",
  "respRG",
  "respRT",
];

// Keep the server-side release projection in lockstep with the browser's
// approved personnel-variant model. A player receives the one variant chosen
// for a Script/Game Plan entry, never the full alternate-personnel collection.
const PLAYER_VARIANT_OVERRIDE_FIELDS = [
  "formation", "formTag1", "formTag2", "under", "back", "shift",
  "motion", "protection", "lineCall", "playTag1", "playTag2",
  "basePlay", "oneWord", "playerNotes",
];
const PLAYER_VARIANT_RULE_FIELDS = [
  "respQ", "respQB", "respF", "respRB", "respT", "respH", "respZ", "respX", "respY",
  "respLT", "respLG", "respC", "respRG", "respRT", "respNotes",
];

// Players may filter by an approved personnel label, but they must not receive
// the alternate variant object (which can carry different formations, rules,
// and coach-only notes). This is intentionally labels-only.
function approvedPersonnelLabels(source) {
  const labels = [cleanString(source?.personnel, 240)];
  asArray(source?.personnelVariants).forEach((variant) => {
    labels.push(cleanString(variant?.personnel, 240));
  });
  const seen = new Set();
  return labels.filter((label) => {
    const key = label.toLocaleLowerCase();
    if (!label || seen.has(key)) return false;
    seen.add(key);
    return true;
  }).slice(0, 24);
}

const PLAYER_FILTER_VARIANT_FIELDS = [
  "formation", "formTag1", "formTag2", "under", "back", "shift",
  "motion", "protection", "lineCall", "playTag1", "playTag2",
  "basePlay", "oneWord",
];

function playerFilterVariants(source) {
  return asArray(source?.personnelVariants)
    .map((variant) => {
      const personnel = cleanString(variant?.personnel, 240);
      if (!personnel) return null;
      const overrides = asObject(variant?.overrides, {});
      const projected = { personnel };
      PLAYER_FILTER_VARIANT_FIELDS.forEach((field) => {
        if (typeof overrides[field] === "string" && overrides[field].trim()) {
          projected[field] = cleanString(overrides[field], MAX_PLAY_FIELD_CHARS);
        }
      });
      return projected;
    })
    .filter(Boolean)
    .slice(0, 24);
}

const RELEASE_VALUE_KEYS = [
  "teamName",
  "motd",
  "playerPortalBranding",
  "playerQuizSettings",
  "playerQuizSourceSettings",
  "playerSignalGameSettings",
  "playerPublishStatus",
  "playerHelmetStickerTypes",
];

function cleanString(value, max = 10000) {
  return String(value == null ? "" : value).trim().slice(0, max);
}

function asObject(value, fallback = {}) {
  return value && typeof value === "object" && !Array.isArray(value) ? value : fallback;
}

function asArray(value) {
  return Array.isArray(value) ? value : [];
}

function readBackupValue(backup, key, fallback) {
  const value = backup && Object.prototype.hasOwnProperty.call(backup, key)
    ? backup[key]
    : undefined;
  if (value === undefined || value === null || value === "") return fallback;
  if (typeof value !== "string") return value;
  try {
    return JSON.parse(value);
  } catch (_err) {
    return fallback;
  }
}

function isPlayerVisible(value) {
  return value === true || value === 1 || value === "1" || value === "true";
}

function isHiddenFromPlayers(play) {
  return play?.playerHidden === true || play?.playerHidden === 1 ||
    play?.playerHidden === "true" || play?.hiddenFromPlayers === true ||
    play?.hiddenFromPlayers === 1 || play?.hiddenFromPlayers === "true";
}

function selectedPersonnelVariantId(play) {
  const requested = cleanString(play?.scriptPersonnelVariantId || play?.personnelVariantId, 160);
  return requested || "base";
}

function resolvePlayerPersonnelVariant(source, selectedId) {
  const base = asObject(source, {});
  const requested = cleanString(selectedId, 160) || "base";
  if (requested === "base") return { ...base, personnelVariantId: "base" };
  const variant = asArray(base.personnelVariants).find((candidate) =>
    cleanString(candidate?.id, 160) === requested && cleanString(candidate?.personnel, 240),
  );
  if (!variant) return { ...base, personnelVariantId: "base" };

  const rawOverrides = asObject(variant.overrides, {});
  const overrides = {};
  PLAYER_VARIANT_OVERRIDE_FIELDS.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(rawOverrides, field)) {
      overrides[field] = rawOverrides[field];
    }
  });
  const rules = asObject(rawOverrides.playerRules, {});
  PLAYER_VARIANT_RULE_FIELDS.forEach((field) => {
    if (Object.prototype.hasOwnProperty.call(rules, field)) overrides[field] = rules[field];
  });
  return {
    ...base,
    ...overrides,
    personnel: cleanString(variant.personnel, 240) || cleanString(base.personnel, 240),
    personnelVariantId: requested,
  };
}

function projectSeparator(play) {
  return {
    isSeparator: true,
    id: cleanString(play?.id, 512),
    label: cleanString(play?.label, 240),
    minutes: Number.isFinite(Number(play?.minutes)) ? Number(play.minutes) : 0,
    color: cleanString(play?.color, 64),
  };
}

export function projectPlayerPlay(play, opts = {}) {
  const entry = asObject(play, null);
  const source = asObject(opts.sourcePlay, entry);
  if (!source || isHiddenFromPlayers(source)) return null;
  if (source.isSeparator) return projectSeparator(source);

  const resolved = resolvePlayerPersonnelVariant(source, selectedPersonnelVariantId(entry));

  const projected = {};
  PLAY_FIELDS.forEach((field) => {
    const value = resolved[field];
    if (typeof value === "string") projected[field] = cleanString(value, MAX_PLAY_FIELD_CHARS);
    else if (typeof value === "number" && Number.isFinite(value)) projected[field] = value;
    else if (typeof value === "boolean") projected[field] = value;
  });
  projected.personnelVariantId = cleanString(resolved.personnelVariantId, 160) || "base";
  projected.approvedPersonnel = approvedPersonnelLabels(source);
  projected.approvedFilterVariants = playerFilterVariants(source);
  const mediaId = cleanString(opts.mediaId || mediaIdForPlay(source), 512);
  if (mediaId) projected.mediaId = mediaId;
  return projected;
}

function projectScript(record, index, resolveMediaId, resolveSourcePlay, releasedMediaIds) {
  const source = asObject(record, {});
  if (!isPlayerVisible(source.playerVisible)) return null;
  const plays = asArray(source.plays)
    .map((play) => {
      const entry = projectPlayerSourceEntry(play, resolveMediaId, resolveSourcePlay, releasedMediaIds);
      // Share only this rep's call, never the coach's menu of alternatives.
      if (entry && !entry.isSeparator && typeof play.scriptPreShift === "string" && play.scriptPreShift.trim()) {
        entry.scriptPreShift = cleanString(play.scriptPreShift, MAX_PLAY_FIELD_CHARS);
      }
      return entry;
    })
    .filter(Boolean);
  if (!plays.some((play) => !play.isSeparator)) return null;
  return {
    id: cleanString(source.id || `released-script-${index + 1}`, 512),
    name: cleanString(source.name || `Published Practice ${index + 1}`, 240),
    date: cleanString(source.date, 64),
    period: cleanString(source.period, 160),
    tempo: cleanString(source.tempo, 160),
    playerVisible: true,
    plays,
    savedAt: cleanString(source.savedAt, 64),
    playerPublishedAt: cleanString(source.playerPublishedAt || source.savedAt, 64),
  };
}

function playerScriptDocumentKey(record, index) {
  const name = cleanString(record?.name, 240).toLocaleLowerCase();
  const date = cleanString(record?.date, 64);
  return name ? `${name}\u001f${date}` : `id:${cleanString(record?.id || index, 512)}`;
}

function playerScriptUpdatedAt(record) {
  return Math.max(
    Date.parse(record?.updatedAt || "") || 0,
    Date.parse(record?.playerPublishedAt || "") || 0,
    Date.parse(record?.savedAt || "") || 0,
  );
}

// Defense in depth: the browser consolidates legacy duplicate documents, but
// a stale device must never make two same-day copies appear on player logins.
// The newest visible revision wins the release projection deterministically.
function newestVisibleScripts(records) {
  const winners = new Map();
  asArray(records).forEach((record, index) => {
    if (record?.deletedAt || !isPlayerVisible(record?.playerVisible)) return;
    const key = playerScriptDocumentKey(record, index);
    const prior = winners.get(key);
    if (!prior || playerScriptUpdatedAt(record) >= playerScriptUpdatedAt(prior.record)) {
      winners.set(key, { record, index });
    }
  });
  return [...winners.values()]
    .sort((left, right) => left.index - right.index)
    .map((entry) => entry);
}

function activeGamePlanKey(source) {
  const gameWeek = asObject(readBackupValue(source, "gameWeek", {}), {});
  return cleanString(gameWeek.opponentName, 512) || "__unassigned__";
}

function isHoldingGamePlanBox(boxId) {
  const id = cleanString(boxId, 160);
  // "holding" was used briefly before the stable __holding ID. Neither is a
  // player assignment, so neither belongs in a player-facing quiz source.
  return id === "__holding" || id === "holding";
}

// Game Plan boards carry a lot of staff-only planning data (targets, notes,
// hidden boxes, sorting, etc.). A player only needs the active board's calls
// and their public bucket labels to take a Game Plan quiz.
function projectActiveGamePlanQuiz(source, resolveMediaId, resolveSourcePlay, releasedMediaIds) {
  const boards = asObject(readBackupValue(source, "gamePlanBoards", {}), {});
  const id = activeGamePlanKey(source);
  const board = asObject(boards[id], null);
  if (!board) return null;

  const assignments = asObject(board.assignments, {});
  const labels = asObject(board.boxLabels, {});
  const seen = new Set();
  const items = [];
  let bucketCount = 0;
  Object.entries(assignments).forEach(([boxId, list]) => {
    if (isHoldingGamePlanBox(boxId)) return;
    const plays = asArray(list).filter((play) => play && !play.isSeparator);
    let hasReleasedPlay = false;
    plays.forEach((play, index) => {
      const projected = projectPlayerSourceEntry(play, resolveMediaId, resolveSourcePlay, releasedMediaIds);
      if (!projected || projected.isSeparator) return;
      hasReleasedPlay = true;
      const signature = projected.mediaId || stablePlaySourceId(projected) || `${boxId}:${index}`;
      if (seen.has(signature)) return;
      seen.add(signature);
      items.push({
        play: projected,
        period: cleanString(labels[boxId] || boxId, 240),
        sourceBox: cleanString(boxId, 160),
        scriptIndex: items.length,
      });
    });
    if (hasReleasedPlay) bucketCount += 1;
  });
  if (!items.length) return null;
  return {
    id,
    title: cleanString(board.sheetTitle || id || "Game Plan", 240),
    subtitle: id === "__unassigned__" ? "Current game plan" : id,
    bucketCount,
    items,
  };
}

function projectQuizSourceSettings(value, scripts, gamePlanQuiz) {
  const raw = asObject(value, {});
  const allowed = new Set(
    asArray(scripts)
      .map((script) => `script:${cleanString(script?.id, 512)}`)
      .filter((key) => key !== "script:"),
  );
  if (gamePlanQuiz?.id) allowed.add(`gameplan:${cleanString(gamePlanQuiz.id, 512)}`);
  const out = {};
  Object.entries(raw).forEach(([key, entry]) => {
    const sourceKey = cleanString(key, 1100);
    if (!allowed.has(sourceKey)) return;
    const state = cleanString(entry?.state || entry, 32).toLowerCase();
    if (!['available', 'locked', 'coach'].includes(state)) return;
    out[sourceKey] = {
      state,
      updatedAt: cleanString(entry?.updatedAt, 64),
    };
  });
  return out;
}

function projectSignal(record) {
  const source = asObject(record, null);
  if (!source || cleanString(source.visibility || "published", 32) === "draft") return null;
  const componentType = cleanString(source.componentType, 80);
  const compareKey = cleanString(source.compareKey, 240);
  if (!componentType || !compareKey) return null;
  const clipKey = cleanString(source.clipKey || `signals/${componentType}/${compareKey}`, 400);
  if (!clipKey.startsWith("signals/")) return null;
  return {
    id: cleanString(source.id || `${componentType}:${compareKey}`, 400),
    category: cleanString(source.category, 80),
    componentType,
    componentValue: cleanString(source.componentValue, 240),
    compareKey,
    clipKey,
    durationMs: Math.max(0, Number(source.durationMs) || 0),
    clipCount: Math.max(0, Number(source.clipCount) || 0),
    visibility: "published",
    updatedAt: cleanString(source.updatedAt, 64),
    // A published signal note is intentionally part of the player signal card.
    notes: cleanString(source.notes, 2000),
  };
}

function dedupePlays(plays) {
  const seen = new Set();
  const out = [];
  plays.forEach((play) => {
    if (!play || play.isSeparator) return;
    const key = play.mediaId || stablePlaySourceId(play) || JSON.stringify(play);
    if (!key || seen.has(key)) return;
    seen.add(key);
    out.push(play);
  });
  return out.slice(0, MAX_PLAYS);
}

function sourceReferenceCandidates(play) {
  if (play?.seasonMediaIsolated === true) {
    const mediaId = cleanString(play.mediaId, 512);
    return mediaId ? [mediaId] : [];
  }
  return [play?.playbookId, play?.sourcePlayId, play?.originalPlayId, play?.id]
    .map((value) => cleanString(value, 512))
    .filter(Boolean);
}

function assertCompatibleSeasonMedia(play, source) {
  if ((play?.seasonMediaIsolated === true) !== (source?.seasonMediaIsolated === true)) {
    throw new Error("A season play conflicts with another play's media identity. Review the playbook before publishing.");
  }
}

function buildCanonicalMediaResolver(sourcePlaybook) {
  const mediaOwners = new Map();
  const sourceToMedia = new Map();
  asArray(sourcePlaybook).forEach((play) => {
    if (!play || play.isSeparator || isHiddenFromPlayers(play)) return;
    const mediaId = mediaIdForPlay(play);
    const stableSource = stablePlaySourceId(play) || cleanString(play?.id, 512);
    if (!mediaId || !stableSource) {
      throw new Error("Every player-visible source play needs a permanent media ID.");
    }
    const owner = mediaOwners.get(mediaId);
    if (owner && (owner.stableSource !== stableSource ||
      owner.seasonMediaIsolated !== (play.seasonMediaIsolated === true))) {
      throw new Error("Two source plays share a media ID. Refresh the playbook so their permanent media IDs can be repaired before saving.");
    }
    mediaOwners.set(mediaId, { stableSource, seasonMediaIsolated: play.seasonMediaIsolated === true });
    sourceReferenceCandidates(play).forEach((reference) => {
      const existing = sourceToMedia.get(reference);
      if (existing && (existing.mediaId !== mediaId ||
        existing.seasonMediaIsolated !== (play.seasonMediaIsolated === true))) {
        throw new Error("Two source plays share a source reference. Repair the imported playbook before saving.");
      }
      sourceToMedia.set(reference, { mediaId, seasonMediaIsolated: play.seasonMediaIsolated === true });
    });
  });
  return (play) => {
    const requestedMediaId = mediaIdForPlay(play);
    const mediaOwner = mediaOwners.get(requestedMediaId);
    if (mediaOwner) assertCompatibleSeasonMedia(play, mediaOwner);
    const linked = sourceReferenceCandidates(play)
      .map((reference) => sourceToMedia.get(reference))
      .find(Boolean);
    if (linked) assertCompatibleSeasonMedia(play, linked);
    return linked?.mediaId || requestedMediaId;
  };
}

function buildCanonicalPlayResolver(sourcePlaybook) {
  const byReference = new Map();
  const byMediaId = new Map();
  asArray(sourcePlaybook).forEach((play) => {
    if (!play || play.isSeparator) return;
    const mediaId = mediaIdForPlay(play);
    if (mediaId && !byMediaId.has(mediaId)) byMediaId.set(mediaId, play);
    sourceReferenceCandidates(play).forEach((reference) => {
      if (!byReference.has(reference)) byReference.set(reference, play);
    });
  });
  return (play) => {
    const source = sourceReferenceCandidates(play)
      .map((reference) => byReference.get(reference))
      .find(Boolean) || byMediaId.get(mediaIdForPlay(play));
    if (source) assertCompatibleSeasonMedia(play, source);
    return source || null;
  };
}

function projectPlayerSourceEntry(play, resolveMediaId, resolveSourcePlay, releasedMediaIds) {
  if (play?.isSeparator) return projectPlayerPlay(play);
  const mediaId = resolveMediaId(play);
  const sourcePlay = resolveSourcePlay(play);
  return sourcePlay && releasedMediaIds.has(mediaId)
    ? projectPlayerPlay(play, { mediaId, sourcePlay })
    : null;
}

function copyReleaseValue(value, depth = 0) {
  if (value === null || value === undefined) return null;
  if (typeof value === "string") return cleanString(value, MAX_PLAY_FIELD_CHARS);
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "boolean") return value;
  if (depth >= MAX_RELEASE_SETTING_DEPTH) return null;
  if (Array.isArray(value)) {
    return value
      .slice(0, MAX_RELEASE_SETTING_ARRAY_ITEMS)
      .map((item) => copyReleaseValue(item, depth + 1))
      .filter((item) => item !== null);
  }
  if (value && typeof value === "object") {
    const out = {};
    Object.entries(value).slice(0, MAX_RELEASE_SETTING_KEYS).forEach(([key, item]) => {
      const cleanKey = cleanString(key, 160);
      const cleanItem = copyReleaseValue(item, depth + 1);
      if (cleanKey && cleanItem !== null) out[cleanKey] = cleanItem;
    });
    return out;
  }
  return null;
}

export function serializePlayerRelease(release) {
  let text = "";
  try {
    text = JSON.stringify(release);
  } catch (_err) {
    throw new Error("The player release could not be serialized safely.");
  }
  const size = new TextEncoder().encode(text).byteLength;
  if (size > MAX_PLAYER_RELEASE_BYTES) {
    throw new Error("The player release exceeds the 8 MiB delivery limit. Reduce player-visible data before saving.");
  }
  return { text, size };
}

async function sha256Hex(text) {
  const bytes = new TextEncoder().encode(text);
  const digest = await crypto.subtle.digest("SHA-256", bytes);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, "0")).join("");
}

function releasePayloadWithoutRevision(release) {
  const source = asObject(release, {});
  const releaseMeta = asObject(source.release, {});
  const { revision: _revision, ...releaseWithoutRevision } = releaseMeta;
  return {
    ...source,
    release: releaseWithoutRevision,
  };
}

// A rebuild timestamp does not change what a player sees or may access.
// Sort object keys so equivalent settings parsed from different clients hash
// identically, while preserving the display order of arrays.
export async function playerReleaseContentHash(release) {
  const { release: metadata, seasonName: _seasonName, ...payload } = releasePayloadWithoutRevision(release);
  const { updatedAt: _updatedAt, ...contentMetadata } = metadata;
  return sha256Hex(JSON.stringify({ ...payload, release: contentMetadata }, (_key, value) => {
    if (!value || typeof value !== "object" || Array.isArray(value)) return value;
    return Object.fromEntries(Object.keys(value).sort().map((key) => [key, value[key]]));
  }));
}

export async function readReusablePlayerRelease(env, teamId, pointer, contentHash) {
  if (!pointer?.playerRelease) return null;
  const metadata = await env.DB.prepare(`
    SELECT content_hash, inner_revision
      FROM team_player_release_media_index
     WHERE team_id = ? AND release_revision = ? AND part = 0
  `).bind(teamId, pointer.playerReleaseRevision).first();
  if (metadata?.content_hash && metadata.inner_revision) {
    if (metadata.content_hash !== contentHash) return null;
    const object = await env.CLIPS.head(pointer.playerRelease.r2Key).catch(() => null);
    if (object?.size !== pointer.playerRelease.size ||
        object.customMetadata?.checksum !== pointer.playerReleaseRevision) return null;
    return {
      descriptor: { ...pointer.playerRelease, revision: pointer.playerReleaseRevision },
      innerRevision: metadata.inner_revision,
    };
  }

  // A release written before the index was introduced can still be reused.
  // Its verified original bytes let the commit backfill that same revision.
  const previous = await readCanonicalPlayerReleaseWithPointer(env, teamId, pointer, { includeText: true }).catch(() => null);
  if (!previous || await playerReleaseContentHash(previous.release) !== contentHash) return null;
  return { text: previous.text, innerRevision: previous.release.release.revision };
}

export async function finalizePlayerRelease(release) {
  const payload = releasePayloadWithoutRevision(release);
  const teamId = cleanString(payload?.release?.teamId, 512);
  if (!teamId) throw new Error("A team ID is required to finalize a player release.");
  const revision = await sha256Hex(JSON.stringify(payload));
  const finalized = {
    ...payload,
    release: { ...payload.release, revision },
  };
  serializePlayerRelease(finalized);
  return finalized;
}

function publicDiagramVersion(mediaId, manifest) {
  return {
    mediaId,
    version: cleanString(manifest?.version, 160),
    checksum: cleanString(manifest?.checksum, 160),
    size: Math.max(0, Number(manifest?.size) || 0),
    contentType: cleanString(manifest?.contentType, 160),
    uploadedAt: cleanString(manifest?.uploadedAt, 64),
  };
}

export async function buildPlayerRelease(backup, opts = {}) {
  const source = asObject(backup, {});
  const teamId = cleanString(opts.teamId, 512);
  if (!teamId) throw new Error("A team ID is required to build a player release.");

  const sourcePlaybook = asArray(readBackupValue(source, "playbook", []));
  const resolveCanonicalMediaId = buildCanonicalMediaResolver(sourcePlaybook);
  const resolveCanonicalSourcePlay = buildCanonicalPlayResolver(sourcePlaybook);
  const releasedPlaybook = sourcePlaybook
    .map((play) => projectPlayerPlay(play, { mediaId: resolveCanonicalMediaId(play) }))
    .filter((play) => play && !play.isSeparator)
    .slice(0, MAX_PLAYS);
  const releasedMediaIds = new Set(releasedPlaybook.map((play) => play.mediaId).filter(Boolean));

  const scripts = newestVisibleScripts(readBackupValue(source, "savedScripts", []))
    .map(({ record: script, index }) => projectScript(script, index, resolveCanonicalMediaId, resolveCanonicalSourcePlay, releasedMediaIds))
    .filter(Boolean)
    .slice(0, MAX_SCRIPTS);
  const gamePlanQuiz = projectActiveGamePlanQuiz(source, resolveCanonicalMediaId, resolveCanonicalSourcePlay, releasedMediaIds);
  const playbook = dedupePlays(releasedPlaybook);

  const signals = asArray(readBackupValue(source, "signals", []))
    .map(projectSignal)
    .filter(Boolean)
    .slice(0, MAX_SIGNALS);

  const diagramMediaIds = [...new Set(playbook.map((play) => cleanString(play.mediaId, 512)).filter(Boolean))].sort();
  // Player playback is authorized strictly by the same permanent media ID
  // carried by the released play. Older display-derived clip keys are
  // recovery input for the one-way migration only; releasing them would let
  // an old manifest appear to belong to a renamed or copied play.
  const clipSigs = new Set(diagramMediaIds);
  signals.forEach((record) => {
    if (record.clipCount > 0 && record.clipKey) clipSigs.add(record.clipKey);
  });

  const values = {};
  RELEASE_VALUE_KEYS.forEach((key) => {
    const value = copyReleaseValue(readBackupValue(source, key, null));
    if (value !== null) values[key] = value;
  });

  const updatedAt = cleanString(opts.updatedAt || source.exportDate || "", 64);
  const diagramManifestMap = opts.env?.DB
    ? await readImageManifests(opts.env, teamId, diagramMediaIds)
    : new Map();
  const diagrams = diagramMediaIds
    .map((mediaId) => {
      const manifest = diagramManifestMap.get(mediaId);
      return manifest?.version ? publicDiagramVersion(mediaId, manifest) : null;
    })
    .filter(Boolean);

  const withoutRevision = {
    schema: PLAYER_RELEASE_SCHEMA,
    release: { teamId, updatedAt },
    team: {
      name: cleanString(values.teamName, 240),
      motd: cleanString(values.motd, 2000),
      branding: asObject(values.playerPortalBranding, {}),
    },
    scripts,
    // This is intentionally a narrow snapshot of the active board, not the
    // editable Game Plan workspace. It gives player quiz clients one stable
    // source without exposing coach planning data or asking the player device
    // to reconstruct a board from its local cache.
    gamePlanQuiz,
    playbook,
    signals,
    settings: {
      playerQuizSettings: asObject(values.playerQuizSettings, {}),
      playerQuizSourceSettings: projectQuizSourceSettings(values.playerQuizSourceSettings, scripts, gamePlanQuiz),
      playerSignalGameSettings: asObject(values.playerSignalGameSettings, {}),
      playerPublishStatus: asObject(values.playerPublishStatus, {}),
      playerHelmetStickerTypes: asArray(values.playerHelmetStickerTypes),
    },
    media: {
      diagramMediaIds,
      // This is a release-time metadata snapshot for diagnostics/prefetch.
      // Authorization is the permanent media ID; the authenticated diagram
      // manifest endpoint always resolves the current team-scoped version.
      // That lets a coach replacement reach players immediately without a
      // high-contention rewrite of the whole release record.
      diagrams,
      clipSigs: [...clipSigs].sort(),
    },
  };
  return finalizePlayerRelease(withoutRevision);
}

export function isPlayerRelease(value, teamId = "") {
  return Boolean(
    value &&
    value.schema === PLAYER_RELEASE_SCHEMA &&
    value.release &&
    (!teamId || value.release.teamId === teamId) &&
    typeof value.release.revision === "string" &&
    Array.isArray(value.media?.diagramMediaIds) &&
    Array.isArray(value.media?.diagrams) &&
    Array.isArray(value.media?.clipSigs),
  );
}

export async function readCanonicalPlayerReleaseWithPointer(env, teamId, pointer, { includeText = false } = {}) {
  const result = await readCurrentPlayerReleaseRevision(env, env?.CLIPS, teamId, pointer);
  if (!result?.metadata || !result?.payload) return null;
  let text = "";
  try {
    text = typeof result.payload.text === "function"
      ? await result.payload.text()
      : await new Response(result.payload.body).text();
  } catch (_err) {
    throw new Error("The current player release bytes could not be read.");
  }
  const checksum = await sha256Hex(text);
  if (checksum !== String(result.metadata.checksum || "").trim().toLowerCase()) {
    throw new Error("The current player release did not match its immutable checksum.");
  }
  let release = null;
  try { release = JSON.parse(text); } catch (_err) { return null; }
  if (!isPlayerRelease(release, teamId)) return null;
  // Display metadata follows the same pointer as the verified bytes, not a
  // later head lookup (which could already belong to a different season).
  return {
    release: { ...release, seasonName: result.pointer.seasonName },
    pointer: result.pointer,
    ...(includeText ? { text } : {}),
  };
}

export async function readCanonicalPlayerRelease(env, teamId) {
  const result = await readCanonicalPlayerReleaseWithPointer(env, teamId);
  return result?.release || null;
}

// Compatibility export retained for media-access callers. It reads the D1/R2
// release pointer, so every player request sees the same committed release as
// the player portal.
export async function readStoredPlayerRelease(env, teamId) {
  return readCanonicalPlayerRelease(env, teamId);
}

export function releaseAllowsDiagram(release, mediaId) {
  const id = cleanString(mediaId, 512);
  return Boolean(id && asArray(release?.media?.diagramMediaIds).includes(id));
}

export function releaseAllowsClip(release, sig) {
  const id = cleanString(sig, 400);
  return Boolean(id && asArray(release?.media?.clipSigs).includes(id));
}

// Tutorial videos (Cloudflare Stream) are authorized by the same permanent
// play media IDs. `diagramMediaIds` is the media-ID set of every released
// play — not only plays with diagrams — so a released play's tutorial is
// viewable and an unreleased play's tutorial fails closed with no release
// schema change.
export function releaseAllowsTutorial(release, mediaId) {
  return releaseAllowsDiagram(release, mediaId);
}
