import type { HtmlExtractorId } from "./tourSources";

export type ParsedHtmlNight = {
  date: string;
  time?: string;
  title?: string;
  venue: string;
  city: string;
  region?: string;
  country?: string;
  ticketUrl?: string;
};

export type HtmlExtractResult = {
  nights: ParsedHtmlNight[];
  skippedAmbiguous: string[];
  notes: string[];
};

const MONTHS: Record<string, string> = {
  jan: "01",
  january: "01",
  feb: "02",
  february: "02",
  mar: "03",
  march: "03",
  apr: "04",
  april: "04",
  may: "05",
  jun: "06",
  june: "06",
  jul: "07",
  july: "07",
  aug: "08",
  august: "08",
  sep: "09",
  sept: "09",
  september: "09",
  oct: "10",
  october: "10",
  nov: "11",
  november: "11",
  dec: "12",
  december: "12",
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

function pad(n: number): string {
  return String(n).padStart(2, "0");
}

function monthNum(token: string): string {
  return MONTHS[token.toLowerCase().replace(/\.$/, "")] ?? "";
}

function isValidIsoDate(date: string): boolean {
  const m = date.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return false;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return false;
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() === month - 1 &&
    d.getUTCDate() === day
  );
}

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'")
    .replace(/&nbsp;/gi, " ")
    .replace(/&ndash;/gi, "-")
    .replace(/&mdash;/gi, "-")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/\s+/g, " ")
    .trim();
}

function stripTags(html: string): string {
  return decodeHtmlEntities(html.replace(/<[^>]+>/g, " "));
}

function parseTime12or24(text: string): string | undefined {
  const m12 = text.match(/\b(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b/i);
  if (m12) {
    let hour = Number(m12[1]);
    const minute = m12[2] ? Number(m12[2]) : 0;
    const period = m12[3].toLowerCase();
    if (hour >= 1 && hour <= 12 && minute >= 0 && minute <= 59) {
      if (period === "pm" && hour !== 12) hour += 12;
      if (period === "am" && hour === 12) hour = 0;
      return `${pad(hour)}:${pad(minute)}`;
    }
  }
  const m24 = text.match(/\b([01]?\d|2[0-3]):([0-5]\d)\b/);
  if (m24) {
    return `${pad(Number(m24[1]))}:${m24[2]}`;
  }
  return undefined;
}

function parseExplicitDate(text: string): string | null {
  // 1. ISO YYYY-MM-DD
  const iso = text.match(/\b(\d{4})-(\d{2})-(\d{2})\b/);
  if (iso) {
    const candidate = `${iso[1]}-${iso[2]}-${iso[3]}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  // 2. Mon DD, YYYY or Month DD YYYY
  const mdy = text.match(
    /\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(\d{4})\b/i,
  );
  if (mdy) {
    const month = monthNum(mdy[1]);
    const candidate = `${mdy[3]}-${month}-${pad(Number(mdy[2]))}`;
    if (month && isValidIsoDate(candidate)) return candidate;
  }

  // 3. DD Mon YYYY
  const dmy = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+(\d{4})\b/i,
  );
  if (dmy) {
    const month = monthNum(dmy[2]);
    const candidate = `${dmy[3]}-${month}-${pad(Number(dmy[1]))}`;
    if (month && isValidIsoDate(candidate)) return candidate;
  }

  // 4. MM/DD/YYYY
  const slash = text.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (slash) {
    const candidate = `${slash[3]}-${pad(Number(slash[1]))}-${pad(Number(slash[2]))}`;
    if (isValidIsoDate(candidate)) return candidate;
  }

  return null;
}

function detectYearlessDateToken(text: string): string | null {
  const m = text.match(
    /\b(?:(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)[a-z]*\.?,?\s+)?(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?\b(?!,?\s*\d{4})/i,
  );
  return m ? m[0].trim() : null;
}

function parseCityRegion(
  rawLocation: string,
  defaultCountry?: string,
): { city: string; region?: string; country?: string } {
  const parts = rawLocation
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean);
  if (parts.length === 0) return { city: "", country: defaultCountry };
  if (parts.length === 1) return { city: parts[0], country: defaultCountry };

  const city = parts[0];
  const second = parts[1];
  const upper = second.toUpperCase();
  if (US_STATES.has(upper)) {
    return { city, region: upper, country: "US" };
  }
  if (CA_PROVINCES.has(upper)) {
    return { city, region: upper, country: "Canada" };
  }
  if (parts.length >= 3) {
    return { city, region: second, country: parts[2] };
  }
  return { city, country: second || defaultCountry };
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function str(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function extractJsonLdEvents(
  html: string,
  defaultTitle: string,
  defaultCountry?: string,
): ParsedHtmlNight[] {
  const nights: ParsedHtmlNight[] = [];
  const blocks = html.matchAll(
    /<script[^>]*type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
  );

  const walk = (node: unknown) => {
    if (!node) return;
    if (Array.isArray(node)) {
      for (const item of node) walk(item);
      return;
    }
    const rec = asRecord(node);
    if (!rec) return;

    const rawType = rec["@type"];
    const types = Array.isArray(rawType) ? rawType.map(String) : [String(rawType ?? "")];
    if (types.some((t) => /event$/i.test(t))) {
      const startDate = str(rec.startDate);
      const isoMatch = startDate.match(/^(\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/);
      if (isoMatch && isValidIsoDate(isoMatch[1])) {
        const location = asRecord(rec.location);
        const address = asRecord(location?.address);
        const venue = str(location?.name);
        const city = str(address?.addressLocality);
        const region = str(address?.addressRegion) || undefined;
        const rawCountry =
          typeof address?.addressCountry === "string"
            ? address.addressCountry.trim()
            : str(asRecord(address?.addressCountry)?.name);
        const country =
          rawCountry === "United States" ? "US" : rawCountry || defaultCountry;
        const offers = Array.isArray(rec.offers)
          ? asRecord(rec.offers[0])
          : asRecord(rec.offers);
        const ticketUrl = str(offers?.url) || str(rec.url) || undefined;
        const title = str(rec.name) || defaultTitle;
        if (venue && city) {
          nights.push({
            date: isoMatch[1],
            time: isoMatch[2] || undefined,
            title,
            venue,
            city,
            region,
            country,
            ticketUrl,
          });
        }
      }
    }

    if (rec["@graph"]) walk(rec["@graph"]);
  };

  for (const block of blocks) {
    try {
      const parsed = JSON.parse(block[1] ?? "") as unknown;
      walk(parsed);
    } catch {
      // Ignore malformed JSON-LD blocks.
    }
  }

  return nights;
}

type DeclarativeSiteConfig = {
  /** Regex matching individual tour row/card HTML blocks when JSON-LD is absent. */
  rowPattern: RegExp;
  /** Optional message indicating the artist currently lists no upcoming dates. */
  emptyPattern?: RegExp;
};

const SITE_CONFIGS: Record<HtmlExtractorId, DeclarativeSiteConfig> = {
  "mark-gagnon": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date|gig)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
  },
  "chris-delia": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date|stop)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
  },
  "mo-amer": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
  },
  "aaron-chen": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
  },
  "jimmy-o-yang": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
  },
  "andrew-santino": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
  },
  "theo-von": {
    rowPattern: /<(?:tr|li|div|article)[^>]*(?:class|id)=["'][^"']*(?:tour|show|event|date)[^"']*["'][^>]*>[\s\S]*?<\/(?:tr|li|div|article)>/gi,
    emptyPattern: /new\s+tour\s+dates\s+(?:are\s+)?coming\s+soon|no\s+upcoming\s+(?:tour\s+)?dates/i,
  },
};

function extractHref(block: string): string | undefined {
  const m = block.match(/href=["'](https?:\/\/[^"']+)["']/i);
  return m?.[1];
}

function extractFieldByClass(block: string, hint: string): string {
  const re = new RegExp(
    `<[^>]*class=["'][^"']*${hint}[^"']*["'][^>]*>([\\s\\S]*?)<\\/[^>]+>`,
    "i",
  );
  const m = block.match(re);
  return m ? stripTags(m[1]) : "";
}

function extractDatetimeAttr(block: string): { date: string; time?: string } | null {
  const m = block.match(/datetime=["'](\d{4}-\d{2}-\d{2})(?:T(\d{2}:\d{2}))?/i);
  if (!m || !isValidIsoDate(m[1])) return null;
  return { date: m[1], time: m[2] || undefined };
}

function collapseHtmlNights(nights: ParsedHtmlNight[]): ParsedHtmlNight[] {
  const byDate = new Map<string, ParsedHtmlNight>();
  for (const night of nights) {
    const prev = byDate.get(night.date);
    if (!prev) {
      byDate.set(night.date, night);
      continue;
    }
    const prevTime = prev.time ?? "99:99";
    const nextTime = night.time ?? "99:99";
    if (nextTime < prevTime) {
      byDate.set(night.date, night);
    } else if (nextTime === prevTime && !prev.ticketUrl && night.ticketUrl) {
      byDate.set(night.date, night);
    }
  }
  return [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date));
}

function extractChrisDeliaTable(
  html: string,
  defaultTitle: string,
): ParsedHtmlNight[] {
  const blockMatch = html.match(
    /<div[^>]*class=["'][^"']*chris-delia-tour-dates[^"']*["'][^>]*>([\s\S]*?)<\/div>/i,
  );
  if (!blockMatch) return [];
  const nights: ParsedHtmlNight[] = [];
  const rows = blockMatch[1].matchAll(/<tr[^>]*>([\s\S]*?)<\/tr>/gi);
  for (const row of rows) {
    const cells = [...row[1].matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)].map((m) => m[1]);
    if (cells.length < 3) continue;
    const date = parseExplicitDate(stripTags(cells[0]));
    if (!date) continue;
    const loc = parseCityRegion(stripTags(cells[1]));
    const venueRaw = stripTags(cells[2]);
    const time = parseTime12or24(venueRaw);
    const venue = venueRaw.replace(/\(\s*\d{1,2}(?::\d{2})?\s*(?:am|pm)\s*\)/gi, "").trim();
    const ticketUrl = cells[3] ? extractHref(cells[3]) : extractHref(row[1]);
    if (!venue || !loc.city) continue;
    nights.push({
      date,
      time,
      title: defaultTitle,
      venue,
      city: loc.city,
      region: loc.region,
      country: loc.country,
      ticketUrl,
    });
  }
  return nights;
}

/**
 * Pure-Node static HTML extractor for official comedian tour pages.
 * Never guesses missing years: rows without an explicit 4-digit year are skipped
 * and returned in `skippedAmbiguous` for human review.
 */
export function extractTourHtml(
  extractor: HtmlExtractorId,
  html: string,
  options: { title: string; country?: string; requiresExplicitYear?: boolean },
): HtmlExtractResult {
  const config = SITE_CONFIGS[extractor];
  const skippedAmbiguous: string[] = [];
  const notes: string[] = [];

  // 1. Prefer structured JSON-LD Event / ComedyEvent data when present.
  const fromJsonLd = extractJsonLdEvents(html, options.title, options.country);
  if (fromJsonLd.length > 0) {
    return {
      nights: collapseHtmlNights(fromJsonLd),
      skippedAmbiguous,
      notes,
    };
  }

  // 1b. Site-specific structured table extractor for chrisdelia.com.
  if (extractor === "chris-delia") {
    const fromTable = extractChrisDeliaTable(html, options.title);
    if (fromTable.length > 0) {
      return {
        nights: collapseHtmlNights(fromTable),
        skippedAmbiguous,
        notes,
      };
    }
  }

  // 2. Check known empty / coming-soon state.
  if (config.emptyPattern?.test(html)) {
    notes.push("Page indicates no upcoming tour dates are currently listed.");
    return { nights: [], skippedAmbiguous, notes };
  }

  // 3. Parse declarative tour rows/cards.
  const nights: ParsedHtmlNight[] = [];
  const seenAmbiguous = new Set<string>();
  const matches = html.matchAll(config.rowPattern);

  for (const match of matches) {
    const block = match[0];
    const plain = stripTags(block);
    if (!plain || plain.length < 6) continue;

    const dtAttr = extractDatetimeAttr(block);
    const explicitDate = dtAttr?.date ?? parseExplicitDate(plain);

    if (!explicitDate) {
      const yearless = detectYearlessDateToken(plain);
      if (yearless) {
        const snippet = plain.slice(0, 100);
        if (!seenAmbiguous.has(snippet)) {
          seenAmbiguous.add(snippet);
          skippedAmbiguous.push(
            `Missing explicit year (${yearless}): "${snippet}"`,
          );
        }
      }
      continue;
    }

    const venue = extractFieldByClass(block, "venue");
    const rawCity =
      extractFieldByClass(block, "city") ||
      extractFieldByClass(block, "location");
    const loc = parseCityRegion(rawCity, options.country);

    if (!venue || !loc.city) {
      skippedAmbiguous.push(
        `Date ${explicitDate} missing venue or city: "${plain.slice(0, 100)}"`,
      );
      continue;
    }

    const time = dtAttr?.time ?? parseTime12or24(plain);
    const ticketUrl = extractHref(block);

    nights.push({
      date: explicitDate,
      time,
      title: options.title,
      venue,
      city: loc.city,
      region: loc.region,
      country: loc.country,
      ticketUrl,
    });
  }

  return {
    nights: collapseHtmlNights(nights),
    skippedAmbiguous,
    notes,
  };
}
