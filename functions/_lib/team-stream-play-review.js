import { TeamStreamError } from "./team-stream-errors.js";

export const PLAY_REVIEW_ONLY_BODY = "Practice review assigned.";

export function normalizeTeamStreamPlayReview(value, isReference) {
  if (value == null) return value;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new TeamStreamError("Choose a valid play review assignment.");
  }
  const { dueDate, practiceId } = value;
  if (typeof dueDate !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(dueDate) || dueDate.startsWith("0000")) {
    throw new TeamStreamError("Choose a valid play review due date.");
  }
  const time = Date.parse(`${dueDate}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== dueDate) {
    throw new TeamStreamError("Choose a valid play review due date.");
  }
  if (practiceId !== undefined && !isReference(practiceId)) {
    throw new TeamStreamError("Choose a valid published practice.", 422, "stream_invalid_reference");
  }
  return { dueDate, ...(practiceId ? { practiceId } : {}) };
}

export function playReviewRequest(review) {
  return review ? { dueDate: review.dueDate, ...(review.practiceId ? { practiceId: review.practiceId } : {}) } : null;
}

export function resolveTeamStreamPlayReview(request, attachedPlayIds, previous, catalog, nextVersion) {
  if (!request) return null;
  const { practiceId } = request;
  const sameSource = Boolean(previous && previous.practiceId === practiceId);
  let playIds = attachedPlayIds;
  if (practiceId) {
    const practice = catalog?.practices.get(practiceId);
    if (!sameSource && !practice) {
      throw new TeamStreamError("Choose a practice from the current player release.", 422, "stream_invalid_reference");
    }
    playIds = sameSource ? previous.playIds : [...new Set(practice.plays.map(({ mediaId }) => mediaId))];
  } else if (!sameSource && catalog && playIds.some((id) => !catalog.plays.has(id))) {
    throw new TeamStreamError("Choose plays from the current player release.", 422, "stream_invalid_reference");
  }
  if (!playIds.length) {
    throw new TeamStreamError("Attach at least one play or choose a published practice for the review.", 422, "stream_invalid_reference");
  }
  // Reordering the same attached plays changes the study presentation order,
  // but does not invalidate the items players have already reviewed.
  const previousIds = new Set(previous?.playIds);
  const sameItems = sameSource && previousIds.size === playIds.length && playIds.every((id) => previousIds.has(id));
  return { ...playReviewRequest(request), playIds, version: sameItems ? previous.version : nextVersion };
}

export function releasedPlayReviewItems(review, catalog) {
  if (!review.practiceId) {
    return review.playIds.map((id) => catalog.plays.get(id)?.play ?? null);
  }
  const practice = catalog.practices.get(review.practiceId);
  const releasedCalls = new Map();
  // Keep the first current call when a practice repeats the same released
  // play. Each assigned play remains a single checklist item.
  for (const call of practice?.plays ?? []) {
    if (!releasedCalls.has(call.mediaId)) releasedCalls.set(call.mediaId, call);
  }
  return review.playIds.map((id) => releasedCalls.get(id) ?? null);
}

export function formatTeamStreamPlayReview(review, catalog, playLabel) {
  const practice = review.practiceId ? catalog.practices.get(review.practiceId) : null;
  const entries = releasedPlayReviewItems(review, catalog);
  return {
    ...playReviewRequest(review),
    ...(practice ? { practiceLabel: practice.label } : {}),
    version: review.version,
    items: review.playIds.map((id, index) => ({
      id,
      label: entries[index] ? playLabel(entries[index]) : "Play unavailable",
      available: Boolean(entries[index]),
    })),
  };
}

export function teamStreamReviewPresentation(review, catalog, playId) {
  if (!review) return null;
  const plays = releasedPlayReviewItems(review, catalog).filter(Boolean);
  const startIndex = playId ? plays.findIndex(({ mediaId }) => mediaId === playId) : 0;
  if (!plays.length || startIndex < 0) return null;
  const practice = review.practiceId ? catalog.practices.get(review.practiceId) : null;
  return { title: practice?.label || "Assigned play review", plays, startIndex };
}
