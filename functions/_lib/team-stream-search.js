import { TEAM_STREAM_POST_ID, assertTeamStreamScope, playLabel } from "./team-stream.js";
import { teamStreamPlayerAudienceSql } from "./team-stream-audience.js";
import { TeamStreamError } from "./team-stream-errors.js";
import { approvedReplyPath } from "./team-stream-feedback.js";

const PAGE_SIZE = 20;
const SNIPPET_LENGTH = 170;
const RESULT_KINDS = new Set(["post", "comment", "question", "answer", "reply"]);
const EMPTY_CATALOG = { plays: new Map(), practices: new Map() };

// Published releases are immutable. Keep one compact, verified projection on
// the isolate so the next query can reuse labels without rereading R2.
let recentCatalog;

async function searchCatalog(session, scope, readCatalog) {
  if (!scope.releaseRevision) return EMPTY_CATALOG;
  const key = JSON.stringify([session.teamId, scope.seasonId, scope.releaseRevision]);
  if (recentCatalog?.key === key) return recentCatalog.catalog;
  const current = await readCatalog();
  const catalog = {
    plays: new Map(Array.from(current.plays, ([id, { label }]) => [id, label])),
    practices: new Map(Array.from(current.practices, ([id, { label, plays }]) => [id, {
      label, calls: plays.map((play) => ({
        id: play.mediaId, label: playLabel(play),
      })),
    }])),
  };
  recentCatalog = { key, catalog };
  return catalog;
}

function searchCursor(value) {
  if (value === null) return null;
  const parts = value.split(":");
  if (parts.length !== 3 || !/^\d{1,12}$/.test(parts[0]) || !TEAM_STREAM_POST_ID.test(parts[1]) || !RESULT_KINDS.has(parts[2])) {
    throw new TeamStreamError("Invalid Bulletin Board search page.", 400, "stream_invalid_search");
  }
  return { createdAt: Number(parts[0]), id: parts[1].toLowerCase(), kind: parts[2] };
}

function searchSnippet(value, terms) {
  const copy = String(value ?? "").trim().replace(/\s+/gu, " ");
  const normalized = copy.toLowerCase();
  const phrase = normalized.indexOf(terms.join(" "));
  const match = phrase >= 0 ? phrase : normalized.indexOf(terms[0]);
  const start = Math.max(0, Array.from(copy.slice(0, Math.max(0, match))).length - 38);
  const characters = Array.from(copy);
  const snippet = characters.slice(start, start + SNIPPET_LENGTH).join("").trim();
  return (start ? "…" : "") + snippet + (start + SNIPPET_LENGTH < characters.length ? "…" : "");
}

function matchesText(value, terms) {
  const lower = value?.toLowerCase() ?? "";
  return terms.every((term) => lower.includes(term));
}

function matchReferences(catalog, terms) {
  const includes = (label) => matchesText(label, terms);
  const plays = new Map([...catalog.plays].filter(([, label]) => includes(label)));
  const practices = new Map();
  for (const [id, { label, calls }] of catalog.practices) {
    const nameMatches = includes(label);
    const matchingCalls = new Map(calls.filter((call) => includes(call.label)).map((call) => [call.id, call.label]));
    if (nameMatches || matchingCalls.size) practices.set(id, { label, nameMatches, matchingCalls });
  }
  return { plays, practices };
}

function searchGlob(term) {
  const pattern = Array.from(term, (character) => {
    // SQLite LOWER is ASCII-only. A GLOB class matches the Unicode simple
    // upper/lower variants without treating user punctuation as wildcards.
    if (character === "[" || character === "*" || character === "?") return `[${character}]`;
    const upper = character.toUpperCase();
    const variants = Array.from(new Set([character, upper, upper.toLowerCase()]))
      .filter((variant) => Array.from(variant).length === 1);
    return variants.length > 1 ? `[${variants.join("")}]` : character;
  }).join("");
  return `*${pattern}*`;
}

function fieldMatches(column) {
  return `NOT EXISTS (SELECT 1 FROM search_terms WHERE COALESCE(${column}, '') NOT GLOB pattern)`;
}

// Limits apply after the audience and message ancestry checks. Each query
// uses the current team's post index and the included posts' message indexes.
const SEARCH_SQL = `WITH
  visible_posts AS MATERIALIZED (
    SELECT p.team_id, p.id, p.author_name, p.body, p.created_at, p.event_json, p.poll_json, p.play_ids_json,
      p.play_review_json, p.mentions_json, p.tutorial_only, p.tutorials_json, p.attachment_only
    FROM team_stream_posts p
    WHERE p.team_id = ?1 AND p.season_id IS ?2 AND p.withdrawn_at IS NULL AND p.post_to_bulletin = 1
      AND (?3 <> 'player' OR ${teamStreamPlayerAudienceSql("p.audience_json", "?4")})
      AND (?4 IS NULL OR EXISTS (
        SELECT 1 FROM users u WHERE u.id = ?4 AND u.role = ?3 AND u.team_id = ?1 AND u.status = 'active'
      ))
  ),
  search_terms AS MATERIALIZED (SELECT value AS pattern FROM json_each(?5)),
  matching_plays AS MATERIALIZED (SELECT value AS id FROM json_each(?6)),
  matching_practices AS MATERIALIZED (
    SELECT key AS id, json_extract(value, '$.nameMatches') AS name_matches,
      json_extract(value, '$.matchingCalls') AS matching_calls FROM json_each(?7)
  ),
  posts AS (
    SELECT p.id AS result_id, p.id AS post_id, 'post' AS kind, p.author_name, p.created_at,
      CASE WHEN p.tutorial_only = 1 OR p.attachment_only = 1 OR json_extract(p.event_json, '$.headlineOnly') = 1
        OR json_extract(p.play_review_json, '$.reviewOnly') = 1 OR json_extract(p.poll_json, '$.pollOnly') = 1
        THEN '' ELSE p.body END AS body,
      json_extract(p.event_json, '$.details.title') AS event_title,
      json_extract(p.poll_json, '$.question') AS poll_question,
      COALESCE(
        (SELECT play.value FROM json_each(p.play_ids_json) play WHERE play.value IN (SELECT id FROM matching_plays) LIMIT 1),
        (SELECT json_extract(mention.value, '$.id') FROM json_each(p.mentions_json) mention
          WHERE json_extract(mention.value, '$.kind') = 'play'
          AND json_extract(mention.value, '$.id') IN (SELECT id FROM matching_plays) LIMIT 1),
        (SELECT play.id FROM json_each(p.tutorials_json) tutorial JOIN matching_plays play ON play.id = json_extract(tutorial.value, '$.playId')
          WHERE EXISTS (SELECT 1 FROM team_tutorial_videos video WHERE video.team_id = p.team_id AND video.media_id = play.id
            AND video.status = 'ready' AND video.stream_uid = json_extract(tutorial.value, '$.uid')) LIMIT 1)
      ) AS matched_play,
      COALESCE(
        (SELECT json_array(id) FROM matching_practices WHERE id = json_extract(p.event_json, '$.details.practiceId')),
        (SELECT json_array(practice.id) FROM json_each(p.mentions_json) mention JOIN matching_practices practice
          ON practice.id = json_extract(mention.value, '$.id')
          WHERE json_extract(mention.value, '$.kind') = 'practice' LIMIT 1),
        (SELECT CASE WHEN name_matches THEN json_array(id) ELSE (
            SELECT json_array(matching_practices.id, assigned.value) FROM json_each(p.play_review_json, '$.playIds') assigned
            WHERE assigned.value IN (SELECT value FROM json_each(matching_practices.matching_calls)) LIMIT 1
          ) END FROM matching_practices WHERE id = json_extract(p.play_review_json, '$.practiceId'))
      ) AS matched_practice,
      json_extract(p.play_ids_json, '$[0]') AS first_play
    FROM visible_posts p
    WHERE ?8 IS NULL OR (p.created_at, p.id, 'post') < (?8, ?9, ?10)
  ),
  messages AS (
    SELECT m.id AS result_id, m.post_id, m.kind, m.author_name, m.created_at,
      CASE WHEN m.tutorial_only = 1 THEN '' ELSE m.body END AS body,
      json_extract(p.event_json, '$.details.title') AS event_title, NULL AS poll_question,
      COALESCE(
        (SELECT id FROM matching_plays WHERE id = m.play_id),
        (SELECT play.id FROM json_each(m.tutorials_json) tutorial JOIN matching_plays play ON play.id = json_extract(tutorial.value, '$.playId')
          WHERE EXISTS (SELECT 1 FROM team_tutorial_videos video WHERE video.team_id = m.team_id AND video.media_id = play.id
            AND video.status = 'ready' AND video.stream_uid = json_extract(tutorial.value, '$.uid')) LIMIT 1)
      ) AS matched_play,
      NULL AS matched_practice, m.play_id AS first_play
    FROM visible_posts p JOIN team_stream_messages m ON m.team_id = p.team_id AND m.post_id = p.id
    WHERE m.moderation_status = 'approved' AND (?8 IS NULL OR (m.created_at, m.id, m.kind) < (?8, ?9, ?10))
      AND (m.parent_id IS NULL OR EXISTS (${approvedReplyPath("m.team_id", "m.post_id", "m.parent_id")}))
  )
  SELECT * FROM posts WHERE ${fieldMatches("body")} OR ${fieldMatches("author_name")}
    OR ${fieldMatches("event_title")} OR ${fieldMatches("poll_question")}
    OR matched_play IS NOT NULL OR matched_practice IS NOT NULL
  UNION ALL
  SELECT * FROM messages WHERE ${fieldMatches("body")} OR ${fieldMatches("author_name")} OR matched_play IS NOT NULL
  ORDER BY created_at DESC, result_id DESC, kind DESC LIMIT ${PAGE_SIZE + 1}`;

export async function searchTeamStream(db, session, scope, query, before, readCatalog) {
  const text = (query ?? "").trim();
  const terms = text.toLowerCase().split(/\s+/u);
  if (text.length < 2 || text.length > 100 || terms.some((term) => /\p{Cc}/u.test(term))) {
    throw new TeamStreamError("Enter 2 to 100 characters to search Bulletin Board.", 400, "stream_invalid_search");
  }
  const cursor = searchCursor(before);
  const catalog = await searchCatalog(session, scope, readCatalog);
  const references = matchReferences(catalog, terms);
  const practiceMatches = Array.from(references.practices, ([id, { nameMatches, matchingCalls }]) =>
    [id, { nameMatches, matchingCalls: [...matchingCalls.keys()] }]);
  const { results = [] } = await db.prepare(SEARCH_SQL).bind(
    session.teamId, scope.seasonId, session.role, session.d1UserId ?? null,
    JSON.stringify(text.split(/\s+/u).map(searchGlob)), JSON.stringify([...references.plays.keys()]),
    JSON.stringify(Object.fromEntries(practiceMatches)), cursor?.createdAt ?? null, cursor?.id ?? null, cursor?.kind ?? null,
  ).all();
  await assertTeamStreamScope(db, session.teamId, scope, true);
  const page = results.slice(0, PAGE_SIZE);
  const last = page.at(-1);
  return {
    results: page.map((row) => {
      const [practiceId, assignedPlayId] = row.matched_practice ? JSON.parse(row.matched_practice) : [];
      const practice = references.practices.get(practiceId);
      const playLabel = references.plays.get(row.matched_play);
      const practiceLabel = practice?.nameMatches ? practice.label : assignedPlayId
        ? practice?.matchingCalls.get(assignedPlayId) : practice?.matchingCalls.values().next().value;
      const contextLabel = matchesText(row.event_title, terms) ? row.event_title
        : playLabel || practiceLabel || row.event_title || row.poll_question || catalog.plays.get(row.first_play) || "";
      return {
        postId: row.post_id, messageId: row.kind === "post" ? null : row.result_id, kind: row.kind,
        authorLabel: row.author_name, body: searchSnippet(row.body, terms), contextLabel: searchSnippet(contextLabel, terms),
        createdAt: row.created_at,
      };
    }),
    nextCursor: last && results.length > PAGE_SIZE ? `${last.created_at}:${last.result_id}:${last.kind}` : null,
  };
}
