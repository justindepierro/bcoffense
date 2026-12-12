import { TeamStreamError } from "./team-stream-errors.js";
import { sha256Hex } from "./workspace-revisions.js";

const EVENT_KINDS = new Set(["practice", "game", "meeting", "deadline", "weight_room", "team_event"]);
const EVENT_DATE = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/;
const EVENT_TIME = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/;
const ZONE_NAME = /^[A-Za-z][A-Za-z0-9_.+-]*(?:\/[A-Za-z0-9_.+-]+)*$/;
const HOUR = 60 * 60 * 1000;
const GOOGLE_DEADLINE_DURATION = 15 * 60 * 1000;
const UTF8 = new TextEncoder();
const CALENDAR_PRIVACY_HEADERS = { "Cache-Control": "private, no-store", "Referrer-Policy": "no-referrer" };
const TEAM_CALENDAR_PRODUCT_ID = "PRODID:-//BCOffense//Team Calendar//EN";

function invalidEvent(message) {
  return new TeamStreamError(message, 400, "stream_invalid_event");
}

function eventText(value, limit, label, { required = false } = {}) {
  if (typeof value !== "string" || /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\uD800-\uDFFF]/u.test(value)) {
    throw invalidEvent(`Enter a valid event ${label}.`);
  }
  const text = value.replace(/\r\n?/g, "\n").trim();
  if ((required && !text) || text.length > limit) {
    throw invalidEvent(`Enter an event ${label} of up to ${limit} characters.`);
  }
  return text;
}

function eventDate(value, label) {
  if (typeof value !== "string" || !EVENT_DATE.test(value) || value.startsWith("0000")) {
    throw invalidEvent(`Choose a valid event ${label}.`);
  }
  const time = Date.parse(`${value}T00:00:00Z`);
  if (!Number.isFinite(time) || new Date(time).toISOString().slice(0, 10) !== value) {
    throw invalidEvent(`Choose a valid event ${label}.`);
  }
  return time;
}

function eventTime(value, label) {
  if (typeof value !== "string" || (value !== "" && !EVENT_TIME.test(value))) {
    throw invalidEvent(`Choose a valid event ${label}.`);
  }
  return value;
}

function zoneFormatter(timeZone) {
  if (typeof timeZone !== "string" || timeZone.length > 64 || !ZONE_NAME.test(timeZone)) {
    throw invalidEvent("Choose a valid event time zone.");
  }
  try {
    return new Intl.DateTimeFormat("en-CA", {
      timeZone, calendar: "iso8601", numberingSystem: "latn", hourCycle: "h23",
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit",
    });
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    throw invalidEvent("Choose a valid event time zone.");
  }
}

function localTimeAsUtc(formatter, time) {
  const parts = Object.fromEntries(formatter.formatToParts(time).map(({ type, value }) => [type, value]));
  return Date.parse(`${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}Z`);
}

export function teamStreamLocalDate(time, timeZone) {
  const parts = Object.fromEntries(zoneFormatter(timeZone).formatToParts(time).map(({ type, value }) => [type, value]));
  return `${parts.year.padStart(4, "0")}-${parts.month}-${parts.day}`;
}

function eventUtcTime(date, time, formatter, label) {
  const wallTime = Date.parse(`${date}T${time}:00Z`);
  const candidates = new Set();
  // Sample offsets on both sides of a transition and check each by converting it back.
  // A repeated wall time picks the first occurrence. A skipped time has no match.
  for (const hours of [-36, -24, -12, 0, 12, 24, 36]) {
    const sample = wallTime + hours * HOUR;
    const candidate = wallTime - (localTimeAsUtc(formatter, sample) - sample);
    if (Number.isFinite(candidate) && localTimeAsUtc(formatter, candidate) === wallTime) candidates.add(candidate);
  }
  if (!candidates.size) {
    throw invalidEvent(`The event ${label} does not exist on that date in this time zone. Choose another time.`);
  }
  return Math.min(...candidates);
}

export function teamStreamLocalDayStart(date, timeZone) {
  const midnight = eventDate(date, "date");
  const formatter = zoneFormatter(timeZone);
  try {
    return eventUtcTime(date, "00:00", formatter, "date");
  } catch (error) {
    if (!(error instanceof TeamStreamError)) throw error;
    // If a clock change skips midnight, find the first instant of the date.
    // Use second boundaries to match the precision of the formatter.
    const firstSample = Math.floor((midnight - 24 * HOUR) / 1000);
    const lastSample = Math.floor((midnight + 24 * HOUR) / 1000);
    let after = firstSample;
    for (; after <= lastSample; after += HOUR / 1000) {
      if (localTimeAsUtc(formatter, after * 1000) >= midnight) break;
    }
    let before = after - HOUR / 1000;
    while (after - before > 1) {
      const sample = Math.floor((before + after) / 2);
      if (localTimeAsUtc(formatter, sample * 1000) < midnight) before = sample;
      else after = sample;
    }
    const local = localTimeAsUtc(formatter, after * 1000);
    if (Number.isFinite(local) && local >= midnight && local < midnight + 24 * HOUR) return after * 1000;
    throw error;
  }
}

export function normalizeTeamStreamEvent(input) {
  if (input === undefined || input === null) return null;
  if (typeof input !== "object" || Array.isArray(input) || !EVENT_KINDS.has(input.kind)) {
    throw invalidEvent("Choose an event type.");
  }
  const { kind, date, timeZone } = input;
  const practiceId = input.practiceId === "" ? null : input.practiceId ?? null;
  if (kind !== "practice" && practiceId !== null) throw invalidEvent("Only a practice event can link a published practice.");
  const title = eventText(input.title, 120, "title", { required: true });
  const location = eventText(input.location ?? "", 240, "location");
  const startDate = eventDate(date, "date");
  const endDate = input.endDate ?? "";
  const lastDate = endDate === "" ? startDate : eventDate(endDate, "end date");
  if (lastDate < startDate) throw invalidEvent("Choose an event end date on or after its start date.");
  const startTime = eventTime(input.startTime ?? "", "start time");
  const endTime = eventTime(input.endTime ?? "", "end time");
  const formatter = zoneFormatter(timeZone);
  if (kind === "deadline" && (endTime || lastDate !== startDate)) {
    throw invalidEvent("Choose one due date or time for a deadline.");
  }
  if (!startTime && endTime) throw invalidEvent("Choose a start time or clear the end time for an all-day event.");
  if (startTime && !endTime && kind !== "deadline") {
    throw invalidEvent("Choose an end time for this event.");
  }
  const startsAt = startTime ? eventUtcTime(date, startTime, formatter, "start time") : startDate;
  const endsAt = !startTime ? lastDate + 24 * HOUR
    : endTime ? eventUtcTime(endDate || date, endTime, formatter, "end time") : null;
  if (endsAt !== null && endsAt <= startsAt) throw invalidEvent("Choose an event end time after its start time.");
  if (new Date(startsAt).getUTCFullYear() < 1 || new Date(endsAt ?? startsAt + GOOGLE_DEADLINE_DURATION).getUTCFullYear() > 9999) {
    throw invalidEvent("Choose an event date within the supported calendar range.");
  }

  return { details: { kind, title, date, startTime, endDate: lastDate === startDate ? "" : endDate, endTime, timeZone, location,
    ...(practiceId !== null ? { practiceId } : {}) }, startsAt, endsAt };
}

export function teamStreamEventLifecycle(event) {
  return { sequence: event.sequence ?? 0, status: event.status ?? "scheduled", changedAt: event.changedAt ?? null };
}

function calendarTimestamp(time) {
  return new Date(time).toISOString().replace(/[-:]|\.\d{3}/g, "");
}

function calendarDate(time, allDay) {
  const timestamp = calendarTimestamp(time);
  return allDay ? timestamp.slice(0, 8) : timestamp;
}

function calendarText(value) {
  return value.replace(/\\/g, "\\\\").replace(/\r\n?|\n/g, "\\n").replace(/[;,]/g, "\\$&");
}

function foldCalendarLine(line) {
  let folded = "";
  let length = 0;
  for (const char of line) {
    const bytes = UTF8.encode(char).length;
    if (length + bytes > 75) {
      folded += "\r\n ";
      length = 1;
    }
    folded += char;
    length += bytes;
  }
  return folded;
}

function calendarEventLink(post, request) {
  const link = new URL("/", request.url);
  link.searchParams.set("push", post.post_to_bulletin === 0 ? "dashboard" : `bulletin:${post.id}`);
  return link.href;
}

async function calendarEventLines(post, link) {
  const { details, startsAt, endsAt } = post.event;
  const { sequence, status, changedAt } = teamStreamEventLifecycle(post.event);
  const allDay = !details.startTime;
  const dateType = allDay ? ";VALUE=DATE" : "";
  const uid = await sha256Hex(JSON.stringify([post.team_id, post.id]));
  return [
    "BEGIN:VEVENT",
    `UID:${uid}@bcoffense.com`,
    `DTSTAMP:${calendarTimestamp((changedAt ?? post.created_at) * 1000)}`,
    `SEQUENCE:${sequence}`,
    `STATUS:${status === "postponed" ? "TENTATIVE" : status === "scheduled" ? "CONFIRMED" : "CANCELLED"}`,
    ...(changedAt === null ? [] : [`LAST-MODIFIED:${calendarTimestamp(changedAt * 1000)}`]),
    `DTSTART${dateType}:${calendarDate(startsAt, allDay)}`,
    ...(endsAt === null ? [] : [`DTEND${dateType}:${calendarDate(endsAt, allDay)}`]),
    `SUMMARY:${calendarText(status === "postponed" ? `POSTPONED · ${details.title} (Date TBA)` : details.title)}`,
    ...(details.location ? [`LOCATION:${calendarText(details.location)}`] : []),
    `DESCRIPTION:${calendarText(link)}`,
    `URL:${link}`,
    "END:VEVENT",
  ];
}

function calendarFileResponse(lines, filename, extraHeaders = {}) {
  const body = lines === null ? null : `${lines.map(foldCalendarLine).join("\r\n")}\r\n`;
  return new Response(body, {
    headers: {
      ...CALENDAR_PRIVACY_HEADERS,
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `inline; filename="${filename}"`,
      ...extraHeaders,
    },
  });
}

export async function teamStreamCalendarResponse(post, request, provider) {
  const link = calendarEventLink(post, request);
  if (provider === "google") {
    const { details, startsAt, endsAt } = post.event;
    if (post.event.status === "canceled") throw new TeamStreamError("This event has been canceled.", 410, "stream_event_canceled");
    if (post.event.status === "postponed") throw new TeamStreamError("This event is postponed. The new date is TBA.", 409, "stream_event_postponed");
    const allDay = !details.startTime;
    const url = new URL("https://calendar.google.com/calendar/render");
    url.searchParams.set("action", "TEMPLATE");
    url.searchParams.set("text", details.title);
    // Google Calendar requires a start and end even for a deadline with no duration.
    const end = endsAt ?? startsAt + GOOGLE_DEADLINE_DURATION;
    url.searchParams.set("dates", `${calendarDate(startsAt, allDay)}/${calendarDate(end, allDay)}`);
    if (!allDay) {
      url.searchParams.set("stz", details.timeZone);
      url.searchParams.set("etz", details.timeZone);
    }
    url.searchParams.set("details", link);
    if (details.location) url.searchParams.set("location", details.location);
    return new Response(null, { status: 302, headers: { ...CALENDAR_PRIVACY_HEADERS, Location: url.href } });
  }
  if (provider !== null) throw invalidEvent("Choose a supported calendar provider.");

  return calendarFileResponse([
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    post.post_to_bulletin === 0 ? TEAM_CALENDAR_PRODUCT_ID : "PRODID:-//BCOffense//Bulletin Board//EN",
    ...await calendarEventLines(post, link),
    "END:VCALENDAR",
  ], "bcoffense-event.ics");
}

export async function teamStreamCalendarFeedResponse(posts, request) {
  const headers = { "X-Robots-Tag": "noindex, nofollow" };
  const filename = "bcoffense-team-calendar.ics";
  if (request.method === "HEAD") return calendarFileResponse(null, filename, headers);

  const events = await Promise.all(posts.flatMap((post) => {
    const link = calendarEventLink(post, request);
    return [calendarEventLines(post, link), ...(post.event.history ?? []).map((event) =>
      calendarEventLines({ ...post, id: event.id, event }, link))];
  }));
  // A calendar needs at least one component even when there are no events yet.
  const components = events.length ? events.flat() : [
    "BEGIN:VTIMEZONE",
    "TZID:Etc/UTC",
    "BEGIN:STANDARD",
    "DTSTART:19700101T000000",
    "TZOFFSETFROM:+0000",
    "TZOFFSETTO:+0000",
    "TZNAME:UTC",
    "END:STANDARD",
    "END:VTIMEZONE",
  ];
  return calendarFileResponse([
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    TEAM_CALENDAR_PRODUCT_ID,
    "X-WR-CALNAME:BCOffense Team Calendar",
    ...components,
    "END:VCALENDAR",
  ], filename, headers);
}
