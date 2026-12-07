import { TeamStreamError } from "./team-stream-errors.js";

const RESULTS_VISIBILITY = new Set(["live", "after_vote", "after_close"]);
const CONTROL_CHARACTER = /[\p{Cc}\p{Cs}]/u;

export function pollIsLocked() {
  return new TeamStreamError("Published poll settings and choices are fixed.", 422, "stream_poll_locked");
}

function invalidPoll() {
  return new TeamStreamError("Enter a question, two to four different choices, and a closing time for the poll.", 422, "stream_invalid_poll");
}

function normalizePollText(value, maxLength) {
  if (typeof value !== "string" || value.length > maxLength || !value.trim() || CONTROL_CHARACTER.test(value)) throw invalidPoll();
  return value.trim();
}

export function normalizeTeamStreamPoll(value) {
  if (value === undefined) return null;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw invalidPoll();
  const { options, closesAt, resultsVisibility } = value;
  if (!Array.isArray(options) || options.length < 2 || options.length > 4 || !RESULTS_VISIBILITY.has(resultsVisibility) ||
      !Number.isSafeInteger(closesAt) || closesAt < 0 || closesAt > 8_640_000_000_000) throw invalidPoll();
  const question = normalizePollText(value.question, 160);
  const choices = options.map((option) => normalizePollText(option, 80));
  const keys = choices.map((choice) => choice.normalize("NFKC").toLowerCase().replace(/\s+/gu, " "));
  if (new Set(keys).size !== choices.length) throw invalidPoll();
  return { question, options: choices, closesAt, resultsVisibility };
}

export function pollRequest(poll) {
  if (!poll) return null;
  const { question, options, closesAt, resultsVisibility } = poll;
  return { question, options, closesAt, resultsVisibility };
}

export function pollClosesInPast() {
  return new TeamStreamError("Choose a closing time in the future before publishing this poll.", 422, "stream_invalid_poll");
}
