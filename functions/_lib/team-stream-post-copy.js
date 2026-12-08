import { readTeamStreamTagDirectory } from "./team-stream-tags.js";
import {
  assertTeamStreamScope, formatTeamStreamPost, readTeamStreamPost, teamStreamPostHasReferences, TeamStreamError,
} from "./team-stream.js";
import { readReadyTeamStreamTutorials } from "./team-stream-tutorials.js";

const EMPTY_CATALOG = { plays: new Map(), practices: new Map() };

export async function readTeamStreamPostDuplicate(env, session, scope, postId, readCatalog) {
  const { teamId } = session;
  const { DB: db } = env;
  const post = await readTeamStreamPost(db, teamId, scope.seasonId, postId, session);
  if (!post) return null;

  const withReferences = teamStreamPostHasReferences(post);
  const audience = post.audience_json ? JSON.parse(post.audience_json) : null;
  const [catalog, tutorials, directory] = await Promise.all([
    withReferences ? readCatalog() : EMPTY_CATALOG,
    readReadyTeamStreamTutorials(db, teamId, post.tutorials),
    audience?.kind === "groups" ? readTeamStreamTagDirectory(env, teamId, scope) : null,
  ]);
  await assertTeamStreamScope(db, teamId, scope, withReferences);
  const current = await readTeamStreamPost(db, teamId, scope.seasonId, postId, session);
  if (!current) return null;
  if (current.revision !== post.revision || current.visibility_revision !== post.visibility_revision) {
    throw new TeamStreamError("This post changed. Reopen it and try again.", 409, "stream_duplicate_changed");
  }

  const card = formatTeamStreamPost(post, catalog, session, tutorials);
  const plays = card.plays.filter(({ available }) => available);
  // Keep plain text when a link was withdrawn or renamed after publishing.
  const mentions = card.mentions.filter(({ available, label, start, end }) =>
    available && card.body.slice(start, end) === `@${label}`);
  const availableTutorials = (card.tutorials ?? []).filter(({ available }) => available);
  const draft = {
    body: card.body, bodyFormat: post.bodyFormat, plays, mentions, tutorials: availableTutorials,
    tags: [], notifyTeam: false, requiresAcknowledgment: post.requiresAcknowledgment,
    ...(post.attachments.length ? { attachments: post.attachments.map((file) => ({ ...file, sourcePostId: post.id })) } : {}),
  };
  let skippedReferences = card.plays.length - plays.length + card.mentions.length - mentions.length +
    post.tutorials.length - availableTutorials.length;
  if (audience?.kind === "staff") draft.audience = { kind: "staff" };
  else if (directory) {
    const groupIds = audience.groups.map(({ id }) => id).filter((id) => directory.groups.get(id)?.memberIds.length);
    draft.audience = { kind: "groups", groupIds, revision: directory.tagsRevision };
    draft.reviewAudience = true;
  }

  if (post.event) {
    const { kind, title, timeZone, location, startTime, endTime, practiceId } = post.event.details;
    const practice = catalog.practices.get(practiceId);
    if (practiceId && !practice) skippedReferences += 1;
    draft.event = {
      kind, title, timeZone, location, startTime, endTime: kind === "deadline" ? "" : endTime,
      date: "", endDate: "", dateOnly: !startTime,
      ...(practice ? { practiceId, practiceLabel: practice.label } : {}),
    };
  }
  if (post.playReview) {
    const { practiceId } = post.playReview;
    const practice = catalog.practices.get(practiceId);
    if (practiceId && !practice) skippedReferences += 1;
    draft.playReview = {
      source: practiceId ? "practice" : "plays", dueDate: "",
      practiceId: practice ? practiceId : "", practiceLabel: practice?.label || "",
    };
  }
  if (post.poll) {
    const { question, options, resultsVisibility } = post.poll;
    draft.poll = { question, options, resultsVisibility, closes: "" };
  }
  return { sourcePostId: postId, draft, skippedReferences };
}
