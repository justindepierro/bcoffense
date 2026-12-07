import { TeamStreamError } from "./team-stream-errors.js";

const TEXT_COLORS = new Set(["blue", "green", "purple", "red"]);
const HIGHLIGHT_COLORS = new Set(["yellow", "green", "blue", "pink"]);
const FORMAT_KEYS = new Set(["start", "end", "bold", "italic", "color", "highlight", "href"]);
const MAX_RANGES = 120;
const MAX_FORMAT_BYTES = 12_000;

function invalidFormat() {
  return new TeamStreamError("The post formatting is invalid. Check the selected text and links.", 422, "stream_invalid_format");
}

function normalizePostLink(href) {
  if (typeof href !== "string" || href.length > 1024 || /[\p{Cc}\p{Cf}\s]/u.test(href)) throw invalidFormat();
  let url;
  try { url = new URL(href); } catch { throw invalidFormat(); }
  if (url.protocol !== "http:" && url.protocol !== "https:" || !url.hostname || url.username || url.password ||
      url.href.length > 1024) throw invalidFormat();
  return url.href;
}

export function normalizeTeamStreamBodyFormat(value, body) {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length > MAX_RANGES) throw invalidFormat();
  let position = 0;
  const ranges = value.map((range) => {
    if (!range || typeof range !== "object" || Array.isArray(range) ||
        Object.keys(range).some((key) => !FORMAT_KEYS.has(key))) throw invalidFormat();
    const { start, end, bold, italic, color, highlight, href } = range;
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < position || end <= start || end > body.length ||
        /[\uD800-\uDFFF]/u.test(body.slice(start, end)) ||
        bold !== undefined && bold !== true || italic !== undefined && italic !== true ||
        color !== undefined && !TEXT_COLORS.has(color) || highlight !== undefined && !HIGHLIGHT_COLORS.has(highlight)) throw invalidFormat();
    position = end;
    const styles = {
      ...(bold ? { bold } : {}), ...(italic ? { italic } : {}),
      ...(color ? { color } : {}), ...(highlight ? { highlight } : {}),
      ...(href !== undefined ? { href: normalizePostLink(href) } : {}),
    };
    if (!Object.keys(styles).length) throw invalidFormat();
    return { start, end, ...styles };
  });
  if (new TextEncoder().encode(JSON.stringify(ranges)).length > MAX_FORMAT_BYTES) throw invalidFormat();
  return ranges;
}

// An older client does not submit formatting. Keep marks over unchanged text,
// without carrying a link from edited words to their replacement.
export function retainTeamStreamBodyFormat(previous, next, ranges) {
  if (!ranges.length || previous === next) return ranges;
  let start = 0;
  let previousEnd = previous.length;
  let nextEnd = next.length;
  while (start < previousEnd && start < nextEnd && previous[start] === next[start]) start++;
  while (previousEnd > start && nextEnd > start && previous[previousEnd - 1] === next[nextEnd - 1]) {
    previousEnd--;
    nextEnd--;
  }
  const shift = nextEnd - previousEnd;
  return ranges.flatMap((range) => range.end <= start ? [range] : range.start >= previousEnd
    ? [{ ...range, start: range.start + shift, end: range.end + shift }] : []);
}
