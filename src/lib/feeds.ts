// Static Atom 1.0 feeds and RFC 5545 iCalendar generators, plus shared
// subscription URL helpers for the React app and static comedian pages.
// Pure functions only so they can be tested without a browser or filesystem.

import type { Comedian, Show } from "../types";
import { addDays, formatTime, placeLabel, tourTitle } from "./display";
import { sortChronological, upcomingShows } from "./filters";
import { placeForShow, type CanonicalCity } from "./geo";
import { safeHttpUrl } from "./safeUrl";

export const CANONICAL_HOST = "comediantracker.com";
export const SITE_URL = `https://${CANONICAL_HOST}`;
export const SITE_NAME = "Comedian Tracker";
export const SITE_TAGLINE = "Upcoming global tour dates for the comedians you love";

export type FeedTarget =
  | string
  | {
      comedianId?: string | null;
      citySlug?: string | null;
    }
  | null
  | undefined;

export type SubscriptionScopeKind = "comedian" | "city" | "all";

export type SubscriptionScope =
  | Comedian
  | {
      comedian?: Comedian | null;
      city?: CanonicalCity | null;
    }
  | null
  | undefined;

export type SubscriptionLinks = {
  /** Which static feed backs these links: one comedian, one city, or all comedians. */
  scope: SubscriptionScopeKind;
  /** Comedian or city name when scoped, or null for all comics. */
  label: string | null;
  /** Absolute webcal:// URL for one-click calendar app subscription. */
  webcalUrl: string;
  /** Relative .ics href (works with Vite base "./"). */
  icsHref: string;
  /** Suggested filename when downloading the .ics file directly. */
  icsDownloadName: string;
  /** Relative Atom feed href (works with Vite base "./"). */
  atomHref: string;
};

export function feedPath(target?: FeedTarget): string {
  if (typeof target === "string" && target) {
    return `/comedians/${encodeURIComponent(target)}/feed.xml`;
  }
  if (target && typeof target === "object") {
    if (target.comedianId) return `/comedians/${encodeURIComponent(target.comedianId)}/feed.xml`;
    if (target.citySlug) return `/cities/${encodeURIComponent(target.citySlug)}/feed.xml`;
  }
  return "/feed.xml";
}

export function calendarPath(target?: FeedTarget): string {
  if (typeof target === "string" && target) {
    return `/comedians/${encodeURIComponent(target)}/calendar.ics`;
  }
  if (target && typeof target === "object") {
    if (target.comedianId) return `/comedians/${encodeURIComponent(target.comedianId)}/calendar.ics`;
    if (target.citySlug) return `/cities/${encodeURIComponent(target.citySlug)}/calendar.ics`;
  }
  return "/calendar.ics";
}

export function webcalUrl(target?: FeedTarget): string {
  return `webcal://${CANONICAL_HOST}${calendarPath(target)}`;
}

function isComedian(value: SubscriptionScope): value is Comedian {
  return Boolean(value && typeof value === "object" && "id" in value && typeof value.id === "string");
}

/**
 * Subscription links for the client app, using relative asset paths so the
 * build works at both comediantracker.com/ and a sub-path (Vite base "./").
 */
export function subscriptionLinks(scope?: SubscriptionScope): SubscriptionLinks {
  const comedian = isComedian(scope) ? scope : scope?.comedian ?? null;
  const city = isComedian(scope) ? null : scope?.city ?? null;

  if (city) {
    const slug = encodeURIComponent(city.slug);
    return {
      scope: "city",
      label: city.city,
      webcalUrl: webcalUrl({ citySlug: city.slug }),
      icsHref: `cities/${slug}/calendar.ics`,
      icsDownloadName: `${city.slug}-comedy-shows.ics`,
      atomHref: `cities/${slug}/feed.xml`,
    };
  }
  if (comedian) {
    const id = encodeURIComponent(comedian.id);
    return {
      scope: "comedian",
      label: comedian.name,
      webcalUrl: webcalUrl(comedian.id),
      icsHref: `comedians/${id}/calendar.ics`,
      icsDownloadName: `${comedian.id}-tour-dates.ics`,
      atomHref: `comedians/${id}/feed.xml`,
    };
  }
  return {
    scope: "all",
    label: null,
    webcalUrl: webcalUrl(),
    icsHref: "calendar.ics",
    icsDownloadName: "comedian-tracker-tour-dates.ics",
    atomHref: "feed.xml",
  };
}

/** Escapes XML text and attribute values. */
export function escapeXml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** Escapes RFC 5545 TEXT property values (Section 3.3.11). */
export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

const utf8Encoder = new TextEncoder();

/**
 * Folds an RFC 5545 content line so no line exceeds 75 UTF-8 octets
 * (Section 3.1), using CRLF + single space continuations without splitting
 * multi-byte UTF-8 characters.
 */
export function foldIcsLine(line: string): string {
  const maxBytes = 75;
  if (utf8Encoder.encode(line).length <= maxBytes) return line;

  const chunks: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = maxBytes;

  for (const ch of line) {
    const chBytes = utf8Encoder.encode(ch).length;
    if (currentBytes + chBytes > limit && current.length > 0) {
      chunks.push(current);
      current = ch;
      currentBytes = chBytes;
      // Continuation lines start with a 1-byte space prefix, leaving 74 bytes.
      limit = maxBytes - 1;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }
  if (current) chunks.push(current);
  return chunks.join("\r\n ");
}

/** Stable RFC 5545 event UID derived from the show's id. */
export function showUid(showId: string): string {
  const clean = showId.trim().replace(/\s+/g, "-");
  return `${clean}@${CANONICAL_HOST}`;
}

/** Normalizes a YYYY-MM-DD or ISO string into an RFC 3339 UTC timestamp. */
export function toAtomTimestamp(value: string): string {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return `${value}T00:00:00Z`;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return "1970-01-01T00:00:00Z";
  return parsed.toISOString().replace(/\.\d{3}Z$/, "Z");
}

/** Normalizes a YYYY-MM-DD or ISO string into an RFC 5545 UTC DTSTAMP. */
export function toIcsDtstamp(value: string): string {
  return toAtomTimestamp(value).replace(/[-:]/g, "");
}

function compactDate(isoDate: string): string {
  return isoDate.replace(/-/g, "");
}

function parseTimeParts(time?: string): { hour: number; minute: number } | null {
  if (!time) return null;
  const match = /^(\d{2}):(\d{2})$/.exec(time.trim());
  if (!match) return null;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return null;
  return { hour, minute };
}

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

function eventDateProps(show: Show): [string, string] {
  const parts = parseTimeParts(show.time);
  if (!parts) {
    const start = compactDate(show.date);
    const end = compactDate(addDays(show.date, 1));
    return [`DTSTART;VALUE=DATE:${start}`, `DTEND;VALUE=DATE:${end}`];
  }
  const start = `${compactDate(show.date)}T${pad2(parts.hour)}${pad2(parts.minute)}00`;
  const endMinutesTotal = parts.hour * 60 + parts.minute + 120;
  const endDate = endMinutesTotal >= 24 * 60 ? addDays(show.date, 1) : show.date;
  const endHour = Math.floor((endMinutesTotal % (24 * 60)) / 60);
  const endMinute = endMinutesTotal % 60;
  const end = `${compactDate(endDate)}T${pad2(endHour)}${pad2(endMinute)}00`;
  return [`DTSTART:${start}`, `DTEND:${end}`];
}

function canonicalCityName(show: Pick<Show, "city" | "region">): string {
  return placeForShow(show)?.city ?? show.city.trim();
}

function verifiedUpcoming(
  shows: Show[],
  today: string,
  comedianId?: string,
  city?: CanonicalCity,
): Show[] {
  const cityKey = city?.city.toLowerCase();
  return sortChronological(
    upcomingShows(shows, today).filter(
      (s) =>
        !s.sample &&
        (!comedianId || s.comedianId === comedianId) &&
        (!cityKey || canonicalCityName(s).toLowerCase() === cityKey),
    ),
  );
}

function showHeading(comedian: Comedian | undefined, show: Show): string {
  const name = comedian?.name ?? show.comedianId;
  const tour = tourTitle(name, show.title);
  return tour ? `${name}: ${tour}` : name;
}

export type FeedOptions = {
  shows: Show[];
  roster: Comedian[];
  /** Build day, YYYY-MM-DD. Past nights are excluded. */
  today: string;
  /** Last modified timestamp (YYYY-MM-DD or ISO 8601). */
  updated: string;
  /** When set, scopes the feed to a single comedian. */
  comedian?: Comedian;
  /** When set, scopes the feed to a single canonical city. */
  city?: CanonicalCity;
  /** For city feeds: whether /cities/<slug>/index.html exists. Defaults to true. */
  cityIndexed?: boolean;
};

/** Generates a valid RFC 5545 iCalendar (.ics) string for all, one comedian, or one city. */
export function calendarIcs(opts: FeedOptions): string {
  const byId = new Map(opts.roster.map((c) => [c.id, c]));
  const items = verifiedUpcoming(opts.shows, opts.today, opts.comedian?.id, opts.city);
  const dtstamp = toIcsDtstamp(opts.updated);

  const calName = opts.comedian
    ? `${opts.comedian.name} Tour Dates`
    : opts.city
      ? `${opts.city.city} Comedy Shows`
      : `${SITE_NAME} — Tour Dates`;
  const calDesc = opts.comedian
    ? `Upcoming stand-up tour dates for ${opts.comedian.name}, checked weekly on ${SITE_NAME}.`
    : opts.city
      ? `Upcoming stand-up comedy shows in ${opts.city.city}, checked weekly on ${SITE_NAME}.`
      : `${SITE_TAGLINE}, checked weekly on ${SITE_NAME}.`;

  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Comedian Tracker//Tour Dates//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(calName)}`,
    `X-WR-CALDESC:${escapeIcsText(calDesc)}`,
    "REFRESH-INTERVAL;VALUE=DURATION:P1W",
    "X-PUBLISHED-TTL:P1W",
  ];

  for (const show of items) {
    const comedian = opts.comedian ?? byId.get(show.comedianId);
    const place = placeLabel(show);
    const location = show.venue ? `${show.venue}, ${place}` : place;
    const summary = `${showHeading(comedian, show)} — ${place}`;
    const pageUrl = `${SITE_URL}/comedians/${encodeURIComponent(show.comedianId)}/`;
    const ticketHref = safeHttpUrl(show.ticketUrl);
    const eventUrl = ticketHref || pageUrl;
    const formattedTime = formatTime(show.time);

    const descParts = [
      showHeading(comedian, show),
      `${show.venue}, ${place}`,
      formattedTime ? `Show time: ${formattedTime} (local)` : null,
      ticketHref ? `Tickets: ${ticketHref}` : null,
      `Details: ${pageUrl}`,
    ].filter(Boolean);

    const [dtstart, dtend] = eventDateProps(show);

    lines.push(
      "BEGIN:VEVENT",
      `UID:${showUid(show.id)}`,
      `DTSTAMP:${dtstamp}`,
      dtstart,
      dtend,
      `SUMMARY:${escapeIcsText(summary)}`,
      `LOCATION:${escapeIcsText(location)}`,
      `DESCRIPTION:${escapeIcsText(descParts.join("\n"))}`,
      `URL:${eventUrl}`,
      "STATUS:CONFIRMED",
      "END:VEVENT",
    );
  }

  lines.push("END:VCALENDAR");
  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}

/** Generates a valid Atom 1.0 XML feed for all, one comedian, or one city. */
export function atomFeedXml(opts: FeedOptions): string {
  const byId = new Map(opts.roster.map((c) => [c.id, c]));
  const items = verifiedUpcoming(opts.shows, opts.today, opts.comedian?.id, opts.city);
  const updated = toAtomTimestamp(opts.updated);

  const target: FeedTarget = opts.comedian
    ? opts.comedian.id
    : opts.city
      ? { citySlug: opts.city.slug }
      : undefined;
  const selfUrl = `${SITE_URL}${feedPath(target)}`;
  const altUrl = opts.comedian
    ? `${SITE_URL}/comedians/${encodeURIComponent(opts.comedian.id)}/`
    : opts.city
      ? opts.cityIndexed === false
        ? `${SITE_URL}/?city=${encodeURIComponent(opts.city.city)}`
        : `${SITE_URL}/cities/${encodeURIComponent(opts.city.slug)}/`
      : `${SITE_URL}/`;
  const title = opts.comedian
    ? `${opts.comedian.name} Tour Dates — ${SITE_NAME}`
    : opts.city
      ? `${opts.city.city} Comedy Shows — ${SITE_NAME}`
      : `${SITE_NAME} — Upcoming Tour Dates`;
  const subtitle = opts.comedian
    ? `Upcoming stand-up tour dates for ${opts.comedian.name}, checked every week.`
    : opts.city
      ? `Upcoming stand-up comedy shows in ${opts.city.city}, checked every week.`
      : `${SITE_TAGLINE}, checked every week.`;

  const entries = items
    .map((show) => {
      const comedian = opts.comedian ?? byId.get(show.comedianId);
      const place = placeLabel(show);
      const time = formatTime(show.time);
      const heading = showHeading(comedian, show);
      const entryId = `${SITE_URL}/comedians/${encodeURIComponent(show.comedianId)}/#show-${encodeURIComponent(show.id)}`;
      const ticketHref = safeHttpUrl(show.ticketUrl);
      const linkHref =
        ticketHref || `${SITE_URL}/comedians/${encodeURIComponent(show.comedianId)}/`;
      const entryTitle = `${heading} — ${place} (${show.date})`;
      const summary = [
        `${show.date}${time ? ` at ${time}` : ""}`,
        `${show.venue}, ${place}`,
        ticketHref ? `Tickets available.` : null,
      ]
        .filter(Boolean)
        .join(" · ");

      return `  <entry>
    <id>${escapeXml(entryId)}</id>
    <title>${escapeXml(entryTitle)}</title>
    <link href="${escapeXml(linkHref)}" rel="alternate" />
    <updated>${escapeXml(updated)}</updated>
    <summary>${escapeXml(summary)}</summary>
  </entry>`;
    })
    .join("\n");

  return `<?xml version="1.0" encoding="UTF-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
  <id>${escapeXml(selfUrl)}</id>
  <title>${escapeXml(title)}</title>
  <subtitle>${escapeXml(subtitle)}</subtitle>
  <link href="${escapeXml(selfUrl)}" rel="self" type="application/atom+xml" />
  <link href="${escapeXml(altUrl)}" rel="alternate" type="text/html" />
  <updated>${escapeXml(updated)}</updated>
  <author>
    <name>${escapeXml(SITE_NAME)}</name>
  </author>${entries ? `\n${entries}` : ""}
</feed>
`;
}
