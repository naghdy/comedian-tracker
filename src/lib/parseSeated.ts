export type SeatedNight = {
  date: string;
  time?: string;
  title: string;
  venue: string;
  city: string;
  region?: string;
  country?: string;
  ticketUrl?: string;
};

export type SeatedParseOptions = {
  title: string;
  titleByYear?: Record<string, string>;
  /** Fixed UTC offset in minutes for specific IANA timezones (e.g. { "America/Edmonton": -420 }). */
  timezoneOffsets?: Record<string, number>;
  /** Exact venue name -> canonical city name override. */
  cityOverrides?: Record<string, string>;
};

export type SeatedParseResult = {
  nights: SeatedNight[];
  skipped: string[];
};

const US_STATES = new Set([
  "AL", "AK", "AZ", "AR", "CA", "CO", "CT", "DE", "FL", "GA",
  "HI", "ID", "IL", "IN", "IA", "KS", "KY", "LA", "ME", "MD",
  "MA", "MI", "MN", "MS", "MO", "MT", "NE", "NV", "NH", "NJ",
  "NM", "NY", "NC", "ND", "OH", "OK", "OR", "PA", "RI", "SC",
  "SD", "TN", "TX", "UT", "VT", "VA", "WA", "WV", "WI", "WY",
  "DC",
]);

const CA_PROVINCES = new Set([
  "AB", "BC", "MB", "NB", "NL", "NS", "NT", "NU", "ON", "PE", "QC", "SK", "YT",
]);

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function pad(n: number) {
  return String(n).padStart(2, "0");
}

/**
 * Convert a UTC ISO timestamp to local YYYY-MM-DD and HH:MM.
 * Supports optional fixed UTC offset override in minutes (e.g. -420 for UTC-7)
 * or standard IANA timezone conversion via Intl.DateTimeFormat.
 */
export function convertUtcToLocal(
  isoUtc: string,
  timezone: string,
  timezoneOffsets?: Record<string, number>,
): { date: string; time: string } | null {
  if (!isoUtc || !/^\d{4}-\d{2}-\d{2}T/.test(isoUtc)) return null;
  const parsed = new Date(isoUtc);
  if (Number.isNaN(parsed.getTime())) return null;

  const fixedOffset = timezone ? timezoneOffsets?.[timezone] : undefined;
  if (typeof fixedOffset === "number" && Number.isFinite(fixedOffset)) {
    const shifted = new Date(parsed.getTime() + fixedOffset * 60_000);
    const date = `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}`;
    const time = `${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}`;
    return { date, time };
  }

  const tz = timezone || "UTC";
  try {
    const formatter = new Intl.DateTimeFormat("en-CA", {
      timeZone: tz,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
    const parts = formatter.formatToParts(parsed);
    const get = (type: Intl.DateTimeFormatPartTypes) =>
      parts.find((p) => p.type === type)?.value ?? "";
    const year = get("year");
    const month = get("month");
    const day = get("day");
    let hour = get("hour");
    const minute = get("minute");
    if (hour === "24") hour = "00";
    if (!year || !month || !day || !hour || !minute) return null;
    return { date: `${year}-${month}-${day}`, time: `${hour}:${minute}` };
  } catch {
    return null;
  }
}

function normalizeCountry(raw: string): string | undefined {
  const c = raw.trim();
  if (!c) return undefined;
  const lower = c.toLowerCase();
  if (lower === "united states" || lower === "usa" || lower === "u.s." || lower === "us") {
    return "US";
  }
  if (lower === "united kingdom" || lower === "uk" || lower === "great britain" || lower === "england" || lower === "scotland" || lower === "wales") {
    return "UK";
  }
  return c;
}

function parseFormattedAddress(address: string): {
  city: string;
  region?: string;
  country?: string;
} {
  const parts = address
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { city: "" };
  if (parts.length === 1) return { city: parts[0] };

  const city = parts[0];
  const second = parts[1];
  const third = parts[2];

  if (parts.length >= 3) {
    return {
      city,
      region: second || undefined,
      country: normalizeCountry(third),
    };
  }

  const upper = second.toUpperCase();
  if (US_STATES.has(upper)) {
    return { city, region: upper, country: "US" };
  }
  if (CA_PROVINCES.has(upper)) {
    return { city, region: upper, country: "Canada" };
  }
  return {
    city,
    country: normalizeCountry(second),
  };
}

const REGION_TIMEZONES: Record<string, string> = {
  // US states
  AL: "America/Chicago", AK: "America/Anchorage", AZ: "America/Phoenix", AR: "America/Chicago",
  CA: "America/Los_Angeles", CO: "America/Denver", CT: "America/New_York", DE: "America/New_York",
  DC: "America/New_York", FL: "America/New_York", GA: "America/New_York", HI: "Pacific/Honolulu",
  ID: "America/Denver", IL: "America/Chicago", IN: "America/Indiana/Indianapolis", IA: "America/Chicago",
  KS: "America/Chicago", KY: "America/New_York", LA: "America/Chicago", ME: "America/New_York",
  MD: "America/New_York", MA: "America/New_York", MI: "America/Detroit", MN: "America/Chicago",
  MS: "America/Chicago", MO: "America/Chicago", MT: "America/Denver", NE: "America/Chicago",
  NV: "America/Los_Angeles", NH: "America/New_York", NJ: "America/New_York", NM: "America/Denver",
  NY: "America/New_York", NC: "America/New_York", ND: "America/Chicago", OH: "America/New_York",
  OK: "America/Chicago", OR: "America/Los_Angeles", PA: "America/New_York", RI: "America/New_York",
  SC: "America/New_York", SD: "America/Chicago", TN: "America/Chicago", TX: "America/Chicago",
  UT: "America/Denver", VT: "America/New_York", VA: "America/New_York", WA: "America/Los_Angeles",
  WV: "America/New_York", WI: "America/Chicago", WY: "America/Denver",
  // Canadian provinces
  AB: "America/Edmonton", BC: "America/Vancouver", MB: "America/Winnipeg", NB: "America/Moncton",
  NL: "America/St_Johns", NS: "America/Halifax", ON: "America/Toronto", PE: "America/Halifax",
  QC: "America/Toronto", SK: "America/Regina",
};

const COUNTRY_TIMEZONES: Record<string, string> = {
  uk: "Europe/London",
  ireland: "Europe/Dublin",
  portugal: "Europe/Lisbon",
  iceland: "Atlantic/Reykjavik",
  france: "Europe/Paris",
  germany: "Europe/Berlin",
  netherlands: "Europe/Amsterdam",
  belgium: "Europe/Brussels",
  luxembourg: "Europe/Luxembourg",
  switzerland: "Europe/Zurich",
  austria: "Europe/Vienna",
  italy: "Europe/Rome",
  spain: "Europe/Madrid",
  sweden: "Europe/Stockholm",
  norway: "Europe/Oslo",
  denmark: "Europe/Copenhagen",
  poland: "Europe/Warsaw",
  czechia: "Europe/Prague",
  "czech republic": "Europe/Prague",
  hungary: "Europe/Budapest",
  croatia: "Europe/Zagreb",
  finland: "Europe/Helsinki",
  greece: "Europe/Athens",
  turkey: "Europe/Istanbul",
  "türkiye": "Europe/Istanbul",
  australia: "Australia/Sydney",
};

function inferTimezone(
  explicitTz: string,
  region?: string,
  country?: string,
): string {
  if (explicitTz) return explicitTz;
  if (region && REGION_TIMEZONES[region.toUpperCase()]) {
    return REGION_TIMEZONES[region.toUpperCase()];
  }
  if (country && COUNTRY_TIMEZONES[country.toLowerCase()]) {
    return COUNTRY_TIMEZONES[country.toLowerCase()];
  }
  return "UTC";
}

function pickTitle(date: string, options: SeatedParseOptions): string {
  const year = date.slice(0, 4);
  return options.titleByYear?.[year] || options.title;
}

/**
 * Parse Seated JSON:API response (`cdn.seated.com/api/tour/{artistId}?include=tour-events`)
 * into one row per local calendar night with the earliest local start time.
 */
export function parseSeatedTour(
  json: unknown,
  options: SeatedParseOptions,
): SeatedParseResult {
  const root = asRecord(json);
  if (!root) return { nights: [], skipped: ["Seated payload is not a JSON object"] };

  const included = Array.isArray(root.included) ? root.included : [];
  const dataItems = Array.isArray(root.data) ? root.data : [];
  const candidates = [...included, ...dataItems];

  const byDate = new Map<string, SeatedNight>();
  const skipped: string[] = [];

  for (const item of candidates) {
    const rec = asRecord(item);
    if (!rec) continue;
    const type = str(rec.type).toLowerCase();
    if (type !== "tour-events" && type !== "tour-event" && type !== "tour_events") {
      continue;
    }

    const attrs = asRecord(rec.attributes) ?? rec;
    const status = str(attrs.status).toLowerCase();
    if (
      status === "canceled" ||
      status === "cancelled" ||
      attrs["is-canceled"] === true ||
      attrs.canceled === true
    ) {
      continue;
    }

    const id = str(rec.id);
    const startsAt =
      str(attrs["starts-at"]) ||
      str(attrs["starts-at-date"]) ||
      str(attrs.starts_at) ||
      str(attrs.startsAt);
    const startsAtDateLocal = str(attrs["starts-at-date-local"]);
    const isStartsAtKnown = attrs["is-starts-at-known"] !== false;
    const venue = str(attrs["venue-name"]) || str(attrs.venue_name) || str(attrs.venue);

    const formattedAddress =
      str(attrs["formatted-address"]) || str(attrs.formatted_address) || str(attrs.location);
    const parsedAddr = parseFormattedAddress(formattedAddress);

    let city = str(attrs.city) || parsedAddr.city;
    if (venue && options.cityOverrides?.[venue]) {
      city = options.cityOverrides[venue];
    }
    const region = str(attrs.state) || str(attrs.region) || parsedAddr.region;
    const country = normalizeCountry(str(attrs.country)) || parsedAddr.country;

    const timezone = inferTimezone(
      str(attrs.timezone) || str(attrs["time-zone"]),
      region,
      country,
    );

    const local = convertUtcToLocal(startsAt, timezone, options.timezoneOffsets);
    const localDate =
      (startsAtDateLocal && /^\d{4}-\d{2}-\d{2}$/.test(startsAtDateLocal)
        ? startsAtDateLocal
        : local?.date) || "";

    if (!localDate) {
      skipped.push(`Seated event ${id || venue || "(unknown)"}: missing or invalid starts-at "${startsAt}"`);
      continue;
    }

    if (!venue || !city) {
      skipped.push(`Seated event ${id || localDate}: missing venue or city`);
      continue;
    }

    const rawUrl =
      str(attrs["primary-link-url"]) ||
      str(attrs["ticket-url"]) ||
      str(attrs.link) ||
      (id ? `https://link.seated.com/${id}` : "");
    const ticketUrl = rawUrl || undefined;

    const night: SeatedNight = {
      date: localDate,
      time: isStartsAtKnown ? local?.time : undefined,
      title: pickTitle(localDate, options),
      venue,
      city,
      region: region || undefined,
      country: country || undefined,
      ticketUrl,
    };

    const existing = byDate.get(localDate);
    if (!existing) {
      byDate.set(localDate, night);
    } else {
      const prevTime = existing.time ?? "99:99";
      const nextTime = night.time ?? "99:99";
      if (nextTime < prevTime) {
        byDate.set(localDate, night);
      } else if (nextTime === prevTime && !existing.ticketUrl && night.ticketUrl) {
        byDate.set(localDate, night);
      }
    }
  }

  return {
    nights: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    skipped,
  };
}
