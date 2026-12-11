import { safeHttpUrl } from "./safeUrl";

const MONTHS: Record<string, number> = {
  jan: 1,
  january: 1,
  feb: 2,
  february: 2,
  mar: 3,
  march: 3,
  apr: 4,
  april: 4,
  may: 5,
  jun: 6,
  june: 6,
  jul: 7,
  july: 7,
  aug: 8,
  august: 8,
  sep: 9,
  sept: 9,
  september: 9,
  oct: 10,
  october: 10,
  nov: 11,
  november: 11,
  dec: 12,
  december: 12,
};

export type LayloNight = {
  date: string;
  venue: string;
  city: string;
  region?: string;
  country?: string;
  ticketUrl?: string;
  title?: string;
  lat?: number;
  lng?: number;
};

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function isoDate(year: number, month: number, day: number) {
  return `${year}-${pad(month)}-${pad(day)}`;
}

function daysInMonth(year: number, month: number) {
  return new Date(year, month, 0).getDate();
}

const MAX_LAYLO_TITLE_LENGTH = 512;

const LAYLO_DATE_RE =
  /^(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\s+(\d{1,2})(?:-(\d{1,2}))?,\s+(\d{4})/i;

/** Expand "Stress Factory - Sept 11-12, 2026 - SOLD OUT" into one row per night. */
export function nightsFromLayloTitle(title: string): { venue: string; dates: string[] } | null {
  if (title.length > MAX_LAYLO_TITLE_LENGTH) return null;

  const parts = title.split(" - ");
  if (parts.length < 2) return null;

  for (let i = 1; i < parts.length; i += 1) {
    const match = parts[i].trim().match(LAYLO_DATE_RE);
    if (!match) continue;

    const venue = parts.slice(0, i).join(" - ").trim();
    if (!venue) return null;

    const month = MONTHS[match[1].toLowerCase()];
    const startDay = Number(match[2]);
    const endDay = match[3] ? Number(match[3]) : startDay;
    const year = Number(match[4]);
    if (!month || !year || !startDay) return null;

    const dates: string[] = [];
    const last = Math.min(endDay, daysInMonth(year, month));
    for (let day = startDay; day <= last; day += 1) {
      dates.push(isoDate(year, month, day));
    }
    return dates.length ? { venue, dates } : null;
  }

  return null;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function coords(location: Record<string, unknown>) {
  let lat = Number(location.latitude);
  let lng = Number(location.longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return {};
  const looksLikeUsLng = (value: number) => value < -60 && value > -130;
  const looksLikeUsLat = (value: number) => value > 20 && value < 55;
  if (looksLikeUsLng(lat) && looksLikeUsLat(lng)) {
    const swap = lat;
    lat = lng;
    lng = swap;
  } else if (Math.abs(lat) > 90 && Math.abs(lng) <= 90) {
    const swap = lat;
    lat = lng;
    lng = swap;
  }
  return { lat, lng };
}

export const US_STATE_CODES: Record<string, string> = {
  alabama: "AL",
  alaska: "AK",
  arizona: "AZ",
  arkansas: "AR",
  california: "CA",
  colorado: "CO",
  connecticut: "CT",
  delaware: "DE",
  "district of columbia": "DC",
  florida: "FL",
  georgia: "GA",
  hawaii: "HI",
  idaho: "ID",
  illinois: "IL",
  indiana: "IN",
  iowa: "IA",
  kansas: "KS",
  kentucky: "KY",
  louisiana: "LA",
  maine: "ME",
  maryland: "MD",
  massachusetts: "MA",
  michigan: "MI",
  minnesota: "MN",
  mississippi: "MS",
  missouri: "MO",
  montana: "MT",
  nebraska: "NE",
  nevada: "NV",
  "new hampshire": "NH",
  "new jersey": "NJ",
  "new mexico": "NM",
  "new york": "NY",
  "north carolina": "NC",
  "north dakota": "ND",
  ohio: "OH",
  oklahoma: "OK",
  oregon: "OR",
  pennsylvania: "PA",
  "rhode island": "RI",
  "south carolina": "SC",
  "south dakota": "SD",
  tennessee: "TN",
  texas: "TX",
  utah: "UT",
  vermont: "VT",
  virginia: "VA",
  washington: "WA",
  "west virginia": "WV",
  wisconsin: "WI",
  wyoming: "WY",
};

export function regionCode(stateName: string) {
  return US_STATE_CODES[stateName.trim().toLowerCase()] || stateName;
}

export type MergeableShow = {
  id: string;
  comedianId: string;
  title?: string;
  venue?: string;
  city: string;
  region?: string;
  country?: string;
  date: string;
  time?: string;
  ticketUrl?: string;
  notes?: string;
  sample?: boolean;
  source?: string;
};

function normalizeCityKey(city: string) {
  return city
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function layloMatchKey(show: Pick<MergeableShow, "comedianId" | "date" | "city">) {
  return `${show.comedianId}|${show.date}|${normalizeCityKey(show.city)}`;
}

/**
 * Merge incoming Laylo rows against existing rows by comedianId, date, and
 * normalized city, preserving curated `id`, `time`, and `notes` when omitted.
 */
export function mergeLayloShows<T extends MergeableShow>(existing: T[], incoming: T[]): T[] {
  const byKey = new Map<string, T>();
  for (const show of existing) {
    const key = layloMatchKey(show);
    if (!byKey.has(key)) byKey.set(key, show);
  }
  return incoming.map((show) => {
    const prev = byKey.get(layloMatchKey(show));
    if (!prev) return show;
    const {
      id: incomingId,
      comedianId,
      title,
      venue,
      city,
      region,
      country,
      date,
      time: incomingTime,
      ticketUrl,
      notes: incomingNotes,
      sample,
      source,
      ...rest
    } = show;
    const id = prev.id || incomingId;
    const time = incomingTime || prev.time;
    const notes = incomingNotes || prev.notes;
    return {
      id,
      comedianId,
      ...(title !== undefined ? { title } : {}),
      ...(venue !== undefined ? { venue } : {}),
      city,
      ...(region !== undefined ? { region } : {}),
      ...(country !== undefined ? { country } : {}),
      date,
      ...(time !== undefined ? { time } : {}),
      ...(ticketUrl !== undefined ? { ticketUrl } : {}),
      ...(notes !== undefined ? { notes } : {}),
      ...(sample !== undefined ? { sample } : {}),
      ...(source !== undefined ? { source } : {}),
      ...rest,
    } as T;
  });
}

function cityName(location: Record<string, unknown>) {
  const name = typeof location.name === "string" ? location.name : "";
  const state = asRecord(location.state);
  const stateName = typeof state?.name === "string" ? state.name : "";
  if (name === "Birmingham" && stateName === "Alabama") return "Birmingham, AL";
  return name;
}

export function parseLayloDrop(json: unknown): LayloNight[] {
  const root = asRecord(json);
  if (!root) return [];
  const products = Array.isArray(root.orderedSubProducts)
    ? root.orderedSubProducts
    : [];
  const nights: LayloNight[] = [];
  const seen = new Set<string>();
  for (const item of products) {
    const rec = asRecord(item);
    if (!rec) continue;
    const title = typeof rec.title === "string" ? rec.title : "";
    const parsed = nightsFromLayloTitle(title);
    const location = asRecord(rec.location) ?? {};
    const venue = parsed?.venue || title.split(" - ")[0] || "";
    const city = cityName(location);
    const state = asRecord(location.state);
    const region = typeof state?.name === "string" ? regionCode(state.name) : undefined;
    const countryRec = asRecord(location.country);
    const country =
      typeof countryRec?.name === "string"
        ? countryRec.name === "United States"
          ? "US"
          : countryRec.name
        : "US";
    const ticketUrl =
      typeof rec.link === "string"
        ? safeHttpUrl(rec.link.split("?")[0])
        : undefined;
    const { lat, lng } = coords(location);
    const dates = parsed?.dates ?? [];
    for (const date of dates) {
      const key = `${date}|${venue}|${city}`;
      if (seen.has(key) || !venue || !city) continue;
      seen.add(key);
      nights.push({
        date,
        venue,
        city,
        region,
        country,
        ticketUrl,
        title: venue,
        lat,
        lng,
      });
    }
  }
  return nights.sort((a, b) => a.date.localeCompare(b.date));
}
