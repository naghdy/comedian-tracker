// Affiliate URL wrapping for primary ticketing partners and secondary resale search links.
// Runs purely at build time (scripts/build-seo.ts) and in the browser (Vite env).
// When env templates are unset, primary links fall back to the raw ticketUrl and
// resale links return null so local dev stays clean.

export type AffiliateConfig = {
  primaryTemplate?: string;
  resaleTemplate?: string;
};

export type ResolvedTicketLink = {
  href: string;
  isAffiliate: boolean;
  domain: string;
};

export type ResaleSearchLink = {
  href: string;
  domain: string;
};

export type ResaleSearchParams = {
  comedianName: string;
  city: string;
  date: string;
  venue?: string;
};

export const AFFILIATE_DISCLOSURE =
  "Official box-office links come first. Some ticket and resale links may earn a small commission at no extra cost.";

const SUPPORTED_PRIMARY_HOST_PATTERNS: readonly RegExp[] = [
  // Ticketmaster global & regional domains (.com, .ca, .co.uk, .com.au, .de, .nl, .no, etc.)
  /^(?:[a-z0-9-]+\.)*ticketmaster\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/,
  // Live Nation global & regional domains (.com, .co.uk, .be, .es, .fr, .de, .asia, livenationadria.com, etc.)
  /^(?:[a-z0-9-]+\.)*livenation(?:adria)?\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|asia|[a-z]{2})$/,
  // TicketWeb domains (.com, .ca, .uk, .co.uk, .ie, etc.)
  /^(?:[a-z0-9-]+\.)*ticketweb\.(?:com(?:\.[a-z]{2})?|co\.[a-z]{2}|[a-z]{2})$/,
];

function parseHttpUrl(raw: string): URL | null {
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return null;
    return parsed;
  } catch {
    return null;
  }
}

/** Strips a leading "www." and lowercases a hostname for consistent analytics reporting. */
export function normalizeDomain(hostname: string): string {
  return hostname.trim().toLowerCase().replace(/^www\./, "");
}

/** Returns true if the hostname belongs to Ticketmaster, Live Nation, or TicketWeb. */
export function isSupportedPrimaryAffiliateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  return SUPPORTED_PRIMARY_HOST_PATTERNS.some((pattern) => pattern.test(host));
}

/** Reads build-time affiliate templates from Vite's import.meta.env when available. */
export function readAffiliateConfig(): AffiliateConfig {
  const env = (import.meta as { env?: Record<string, string | undefined> }).env;
  return {
    primaryTemplate: env?.VITE_AFFILIATE_PRIMARY_TEMPLATE,
    resaleTemplate: env?.VITE_AFFILIATE_RESALE_TEMPLATE,
  };
}

/**
 * Resolves a primary `Tickets` URL. Wraps supported Ticketmaster, Live Nation, and
 * TicketWeb URLs using `config.primaryTemplate` (expecting `{url}`), preserving all
 * destination query parameters and hash fragments. Falls back to the raw URL when
 * the domain is unsupported or the template is unset/invalid.
 */
export function resolvePrimaryTicketLink(
  ticketUrl: string,
  config: AffiliateConfig = readAffiliateConfig(),
): ResolvedTicketLink {
  const trimmed = ticketUrl.trim();
  const parsed = parseHttpUrl(trimmed);
  if (!parsed) {
    return { href: trimmed, isAffiliate: false, domain: "" };
  }

  const domain = normalizeDomain(parsed.hostname);
  const template = config.primaryTemplate?.trim() ?? "";

  if (!template || !template.includes("{url}") || !isSupportedPrimaryAffiliateHost(parsed.hostname)) {
    return { href: trimmed, isAffiliate: false, domain };
  }

  const candidate = template.replaceAll("{url}", encodeURIComponent(trimmed));
  const wrapped = parseHttpUrl(candidate);
  if (!wrapped) {
    return { href: trimmed, isAffiliate: false, domain };
  }

  return {
    href: candidate,
    isAffiliate: true,
    domain,
  };
}

/**
 * Builds a secondary-market resale search URL from comedian name, city, and show date
 * using `config.resaleTemplate`. Returns null when the template is unset or invalid so
 * the `Resale` link hides cleanly in local development.
 */
export function buildResaleSearchUrl(
  params: ResaleSearchParams,
  config: AffiliateConfig = readAffiliateConfig(),
): ResaleSearchLink | null {
  const template = config.resaleTemplate?.trim() ?? "";
  if (!template) return null;

  const comedian = params.comedianName.trim();
  const city = params.city.trim();
  const date = params.date.trim();
  const venue = params.venue?.trim() ?? "";
  if (!comedian) return null;

  const query = [comedian, city, date].filter(Boolean).join(" ");
  const candidate = template
    .replaceAll("{query}", encodeURIComponent(query))
    .replaceAll("{comedian}", encodeURIComponent(comedian))
    .replaceAll("{city}", encodeURIComponent(city))
    .replaceAll("{date}", encodeURIComponent(date))
    .replaceAll("{venue}", encodeURIComponent(venue));

  const parsed = parseHttpUrl(candidate);
  if (!parsed) return null;

  return {
    href: candidate,
    domain: normalizeDomain(parsed.hostname),
  };
}
