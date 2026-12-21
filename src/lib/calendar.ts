import type { Comedian, Show } from "../types";
import { addDays, placeLabel, tourTitle } from "./display";
import { slugify } from "./filters";
import { safeHttpUrl } from "./safeUrl";
import { isValidIsoDate } from "./viewState";

const SITE_URL = "https://comediantracker.com";
const DEFAULT_DURATION_HOURS = 2;
const encoder = new TextEncoder();

export type IcsOptions = {
  /** Calendar display name (X-WR-CALNAME). */
  calName?: string;
  /** UTC timestamp YYYYMMDDTHHMMSSZ for deterministic output in tests/builds. */
  dtstamp?: string;
};

/** Backlink to this comedian on Comedian Tracker. */
export function comedianBacklink(comedianId: string): string {
  return `${SITE_URL}/?comedian=${encodeURIComponent(comedianId)}`;
}

/** RFC 5545 §3.3.11 TEXT escaping for backslashes, semicolons, commas, and newlines. */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

/** Strips CR, LF, and ASCII control characters from non-TEXT iCalendar tokens. */
function sanitizeIcsToken(value: string): string {
  return value
    .replace(/[\x00-\x1f\x7f]+/g, "")
    .trim()
    .replace(/\s+/g, "-");
}

/** RFC 5545 §3.1 content line folding at 75 UTF-8 octets using CRLF + space. */
export function foldIcsLine(line: string): string {
  const clean = line.replace(/[\r\n]+/g, "");
  if (encoder.encode(clean).length <= 75) return clean;
  const parts: string[] = [];
  let current = "";
  let bytes = 0;
  let limit = 75;

  for (const ch of clean) {
    const chBytes = encoder.encode(ch).length;
    if (bytes + chBytes > limit && current) {
      parts.push(current);
      current = ch;
      bytes = chBytes;
      limit = 74; // Continuation lines start with a 1-byte leading space.
    } else {
      current += ch;
      bytes += chBytes;
    }
  }
  if (current) parts.push(current);
  return parts.join("\r\n ");
}

function sanitizeDtstamp(value?: string): string {
  if (!value) return formatUtcStamp();
  const clean = value.replace(/[\x00-\x1f\x7f\s]+/g, "");
  return /^\d{8}T\d{6}Z$/.test(clean) ? clean : formatUtcStamp();
}

function formatUtcStamp(date: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${date.getUTCFullYear()}` +
    `${pad(date.getUTCMonth() + 1)}` +
    `${pad(date.getUTCDate())}T` +
    `${pad(date.getUTCHours())}` +
    `${pad(date.getUTCMinutes())}` +
    `${pad(date.getUTCSeconds())}Z`
  );
}

function parseTime(time?: string): { hour: number; minute: number } | null {
  if (!time) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function compactDate(isoDate: string): string {
  return isoDate.replace(/\D/g, "").slice(0, 8);
}

function formatLocalDateTime(isoDate: string, hour: number, minute: number): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${compactDate(isoDate)}T${pad(hour)}${pad(minute)}00`;
}

function addHoursLocal(
  isoDate: string,
  hour: number,
  minute: number,
  hours: number,
): string {
  const [year, month, day] = isoDate.split("-").map(Number);
  const dt = new Date(Date.UTC(year, month - 1, day, hour, minute));
  dt.setUTCHours(dt.getUTCHours() + hours);
  const pad = (n: number) => String(n).padStart(2, "0");
  return (
    `${dt.getUTCFullYear()}${pad(dt.getUTCMonth() + 1)}${pad(dt.getUTCDate())}` +
    `T${pad(dt.getUTCHours())}${pad(dt.getUTCMinutes())}00`
  );
}

function eventSummary(show: Show, comedian?: Comedian): string {
  const name = comedian?.name ?? "Comedy Show";
  const tour = tourTitle(name, show.title);
  return tour ? `${name}: ${tour}` : name;
}

function eventLocation(show: Show): string {
  const place = placeLabel(show);
  return show.venue ? `${show.venue}, ${place}` : place;
}

function eventDescription(show: Show, comedian?: Comedian): string {
  const name = comedian?.name ?? "Comedy Show";
  const tour = tourTitle(name, show.title);
  const lines: string[] = [tour ? `${name} — ${tour}` : name, eventLocation(show)];
  const ticketHref = safeHttpUrl(show.ticketUrl);
  if (ticketHref) lines.push(`Tickets: ${ticketHref}`);
  lines.push(`More dates on Comedian Tracker: ${comedianBacklink(show.comedianId)}`);
  return lines.join("\n");
}

function formatEventLines(
  show: Show,
  comedian: Comedian | undefined,
  dtstamp: string,
): string[] {
  if (!isValidIsoDate(show.date)) return [];
  const parsedTime = parseTime(show.time);
  const backlink = comedianBacklink(show.comedianId);
  const uid = sanitizeIcsToken(show.id) || "show";
  const safeDtstamp = sanitizeDtstamp(dtstamp);
  const lines = [
    "BEGIN:VEVENT",
    `UID:${uid}@comediantracker.com`,
    `DTSTAMP:${safeDtstamp}`,
  ];

  if (parsedTime) {
    lines.push(
      `DTSTART:${formatLocalDateTime(show.date, parsedTime.hour, parsedTime.minute)}`,
      `DTEND:${addHoursLocal(show.date, parsedTime.hour, parsedTime.minute, DEFAULT_DURATION_HOURS)}`,
    );
  } else {
    lines.push(
      `DTSTART;VALUE=DATE:${compactDate(show.date)}`,
      `DTEND;VALUE=DATE:${compactDate(addDays(show.date, 1))}`,
    );
  }

  lines.push(
    `SUMMARY:${escapeIcsText(eventSummary(show, comedian))}`,
    `LOCATION:${escapeIcsText(eventLocation(show))}`,
    `DESCRIPTION:${escapeIcsText(eventDescription(show, comedian))}`,
    `URL:${backlink}`,
    "END:VEVENT",
  );

  return lines;
}

/** Formats an RFC 5545 VCALENDAR file containing one or more shows. */
export function formatShowsIcs(
  shows: Show[],
  comediansById: Record<string, Comedian | undefined>,
  opts: IcsOptions = {},
): string {
  const dtstamp = sanitizeDtstamp(opts.dtstamp);
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Comedian Tracker//Tour Dates//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
  ];

  if (opts.calName) {
    lines.push(`X-WR-CALNAME:${escapeIcsText(opts.calName)}`);
  }

  for (const show of shows) {
    lines.push(...formatEventLines(show, comediansById[show.comedianId], dtstamp));
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/** Formats an RFC 5545 VCALENDAR file for a single show. */
export function formatShowIcs(
  show: Show,
  comedian?: Comedian,
  opts: IcsOptions = {},
): string {
  return formatShowsIcs([show], { [show.comedianId]: comedian }, opts);
}

/** Builds a Google Calendar "Add event" URL for a single show. */
export function googleCalendarUrl(show: Show, comedian?: Comedian): string {
  const parsedTime = parseTime(show.time);
  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: eventSummary(show, comedian),
  });
  if (isValidIsoDate(show.date)) {
    const dates = parsedTime
      ? `${formatLocalDateTime(show.date, parsedTime.hour, parsedTime.minute)}/${addHoursLocal(show.date, parsedTime.hour, parsedTime.minute, DEFAULT_DURATION_HOURS)}`
      : `${compactDate(show.date)}/${compactDate(addDays(show.date, 1))}`;
    params.set("dates", dates);
  }
  params.set("location", eventLocation(show));
  params.set("details", eventDescription(show, comedian));

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

/** Filename for a single-show .ics download. */
export function showIcsFilename(show: Show, comedian?: Comedian): string {
  const who = slugify(comedian?.name ?? show.comedianId) || "show";
  const where = slugify(show.city) || "event";
  const datePart = isValidIsoDate(show.date) ? show.date : slugify(show.date) || "date";
  return `${who}-${datePart}-${where}.ics`;
}

/** Triggers a browser download of an .ics file. */
export function downloadIcs(filename: string, content: string): void {
  if (typeof document === "undefined" || typeof URL === "undefined") return;
  const blob = new Blob([content], { type: "text/calendar;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
