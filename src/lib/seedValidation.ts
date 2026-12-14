import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

export type ValidatableComedian = {
  id: string;
  name?: string;
};

export type ValidatableShow = {
  id?: string;
  comedianId?: string;
  city?: string;
  date?: string;
  sample?: boolean;
  source?: string;
};

export type SeedValidationOptions = {
  comedians: ValidatableComedian[];
  shows: ValidatableShow[];
  activeFeedComedianIds?: string[];
  minActiveFeedNights?: number;
};

export type BelowFloorFeed = {
  comedianId: string;
  count: number;
  min: number;
};

export type SeedValidationResult = {
  ok: boolean;
  missingComedian: string[];
  missingFields: string[];
  duplicateIds: string[];
  sampleRows: string[];
  belowFloorFeeds: BelowFloorFeed[];
};

export function validateSeedData({
  comedians,
  shows,
  activeFeedComedianIds = [],
  minActiveFeedNights = 1,
}: SeedValidationOptions): SeedValidationResult {
  const comedianIds = new Set(comedians.map((c) => c.id));
  const missingComedian: string[] = [];
  const missingFields: string[] = [];
  const seenIds = new Set<string>();
  const duplicateIdSet = new Set<string>();
  const sampleRows: string[] = [];
  const countsByComedian = new Map<string, number>();

  for (let i = 0; i < shows.length; i += 1) {
    const show = shows[i];
    const id = typeof show.id === "string" ? show.id.trim() : "";
    const comedianId = typeof show.comedianId === "string" ? show.comedianId.trim() : "";
    const city = typeof show.city === "string" ? show.city.trim() : "";
    const date = typeof show.date === "string" ? show.date.trim() : "";
    const label = id || `row[${i}]`;

    if (!id || !comedianId || !city || !date) {
      missingFields.push(label);
    }
    if (!comedianId || !comedianIds.has(comedianId)) {
      missingComedian.push(label);
    }
    if (id) {
      if (seenIds.has(id)) {
        duplicateIdSet.add(id);
      } else {
        seenIds.add(id);
      }
    }
    if (show.sample || show.source === "sample") {
      sampleRows.push(label);
    }
    if (comedianId) {
      countsByComedian.set(comedianId, (countsByComedian.get(comedianId) ?? 0) + 1);
    }
  }

  const floor = Number.isFinite(minActiveFeedNights) && minActiveFeedNights >= 1
    ? Math.floor(minActiveFeedNights)
    : 1;
  const belowFloorFeeds: BelowFloorFeed[] = [];
  for (const comedianId of new Set(activeFeedComedianIds)) {
    const count = countsByComedian.get(comedianId) ?? 0;
    if (count < floor) {
      belowFloorFeeds.push({ comedianId, count, min: floor });
    }
  }

  const duplicateIds = [...duplicateIdSet];
  const ok =
    missingComedian.length === 0 &&
    missingFields.length === 0 &&
    duplicateIds.length === 0 &&
    sampleRows.length === 0 &&
    belowFloorFeeds.length === 0;

  return {
    ok,
    missingComedian,
    missingFields,
    duplicateIds,
    sampleRows,
    belowFloorFeeds,
  };
}

export const DEFAULT_FETCH_TIMEOUT_MS = 15_000;
export const DEFAULT_MAX_REDIRECTS = 5;

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type DnsLookupAddress = {
  address: string;
  family?: number;
};

export type DnsLookupFn = (hostname: string) => Promise<DnsLookupAddress[]>;

export type FetchOptions = {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  maxRedirects?: number;
  fetchImpl?: typeof fetch;
  lookupImpl?: DnsLookupFn;
};

const defaultDnsLookup: DnsLookupFn = (hostname) => lookup(hostname, { all: true });

function parseIpv4Octets(ip: string): [number, number, number, number] | null {
  const parts = ip.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    const value = Number(part);
    if (!Number.isInteger(value) || value < 0 || value > 255) return null;
    octets.push(value);
  }
  return [octets[0], octets[1], octets[2], octets[3]];
}

function isPublicIpv4(ip: string): boolean {
  const octets = parseIpv4Octets(ip);
  if (!octets) return false;
  const [a, b] = octets;
  if (a === 0) return false; // 0.0.0.0/8 (unspecified / this network)
  if (a === 10) return false; // 10.0.0.0/8 (RFC1918 private)
  if (a === 100 && b >= 64 && b <= 127) return false; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return false; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return false; // 169.254.0.0/16 (link-local)
  if (a === 172 && b >= 16 && b <= 31) return false; // 172.16.0.0/12 (RFC1918 private)
  if (a === 192 && b === 168) return false; // 192.168.0.0/16 (RFC1918 private)
  if (a >= 224) return false; // 224.0.0.0/4 (multicast) and 240.0.0.0/4 (reserved/broadcast)
  return true;
}

function parseIpv6Groups(ip: string): number[] | null {
  const withoutZone = ip.split("%")[0];
  const halves = withoutZone.split("::");
  if (halves.length > 2) return null;

  const parseSide = (side: string): number[] | null => {
    if (!side) return [];
    const tokens = side.split(":");
    const groups: number[] = [];
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i];
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null;
        const octets = parseIpv4Octets(token);
        if (!octets) return null;
        groups.push((octets[0] << 8) | octets[1], (octets[2] << 8) | octets[3]);
      } else {
        if (!/^[0-9a-fA-F]{1,4}$/.test(token)) return null;
        groups.push(Number.parseInt(token, 16));
      }
    }
    return groups;
  };

  const left = parseSide(halves[0]);
  if (!left) return null;

  if (halves.length === 1) {
    return left.length === 8 ? left : null;
  }

  const right = parseSide(halves[1]);
  if (!right) return null;

  const missing = 8 - (left.length + right.length);
  if (missing < 1) return null;

  return [...left, ...new Array<number>(missing).fill(0), ...right];
}

function isPublicIpv6(ip: string): boolean {
  const groups = parseIpv6Groups(ip);
  if (!groups) return false;

  const allZeroPrefix =
    groups[0] === 0 &&
    groups[1] === 0 &&
    groups[2] === 0 &&
    groups[3] === 0 &&
    groups[4] === 0;

  // :: (unspecified) and ::1 (loopback)
  if (allZeroPrefix && groups[5] === 0 && groups[6] === 0 && (groups[7] === 0 || groups[7] === 1)) {
    return false;
  }
  // ::ffff:0:0/96 (IPv4-mapped IPv6)
  if (allZeroPrefix && groups[5] === 0xffff) {
    return false;
  }
  // fc00::/7 (unique-local)
  if ((groups[0] & 0xfe00) === 0xfc00) {
    return false;
  }
  // fe80::/10 (link-local)
  if ((groups[0] & 0xffc0) === 0xfe80) {
    return false;
  }
  // ff00::/8 (multicast)
  if ((groups[0] & 0xff00) === 0xff00) {
    return false;
  }
  return true;
}

export function isPublicIpAddress(ip: string): boolean {
  const normalized = ip.split("%")[0];
  const family = isIP(normalized);
  if (family === 4) return isPublicIpv4(normalized);
  if (family === 6) return isPublicIpv6(normalized);
  return false;
}

export async function assertPublicHttpsUrl(
  rawUrl: string,
  lookupImpl: DnsLookupFn = defaultDnsLookup,
): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error(`Invalid URL: ${rawUrl}`);
  }

  if (parsed.protocol !== "https:") {
    throw new Error(`Disallowed URL protocol "${parsed.protocol}" (only https: is allowed)`);
  }

  if (parsed.username || parsed.password) {
    throw new Error("URLs with embedded credentials are not allowed");
  }

  const rawHost = parsed.hostname;
  if (!rawHost) {
    throw new Error("URL is missing a hostname");
  }

  const unbracketedHost =
    rawHost.startsWith("[") && rawHost.endsWith("]") ? rawHost.slice(1, -1) : rawHost;
  const normalizedHost = unbracketedHost.toLowerCase().replace(/\.+$/, "");

  if (!normalizedHost || normalizedHost === "localhost" || normalizedHost.endsWith(".localhost")) {
    throw new Error(`Disallowed hostname "${rawHost}"`);
  }

  if (isIP(unbracketedHost) !== 0) {
    if (!isPublicIpAddress(unbracketedHost)) {
      throw new Error(`Disallowed non-public IP address "${unbracketedHost}"`);
    }
    return parsed;
  }

  const records = await lookupImpl(normalizedHost);
  if (!records.length) {
    throw new Error(`DNS lookup returned no addresses for "${normalizedHost}"`);
  }

  for (const record of records) {
    if (!isPublicIpAddress(record.address)) {
      throw new Error(
        `Hostname "${normalizedHost}" resolved to disallowed non-public IP address "${record.address}"`,
      );
    }
  }

  return parsed;
}

const textEncoder = new TextEncoder();
const textDecoder = new TextDecoder("utf-8");

async function readTextWithLimit(response: Response, maxBytes: number): Promise<string> {
  const contentLengthHeader = response.headers?.get?.("content-length") ?? null;
  if (contentLengthHeader !== null) {
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      await response.body?.cancel();
      throw new Error(`Response too large (${contentLength} bytes > ${maxBytes} byte limit)`);
    }
  }

  if (!response.body) {
    const text = await response.text();
    if (textEncoder.encode(text).byteLength > maxBytes) {
      throw new Error(`Response exceeded ${maxBytes} byte limit`);
    }
    return text;
  }

  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      totalBytes += value.byteLength;
      if (totalBytes > maxBytes) {
        await reader.cancel();
        throw new Error(`Response exceeded ${maxBytes} byte limit`);
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const merged = new Uint8Array(totalBytes);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return textDecoder.decode(merged);
}

async function fetchResponseWithTimeout(
  url: string,
  {
    headers,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    fetchImpl = fetch,
    lookupImpl = defaultDnsLookup,
  }: FetchOptions = {},
): Promise<Response> {
  const redirectLimit =
    Number.isFinite(maxRedirects) && maxRedirects >= 0
      ? Math.floor(maxRedirects)
      : DEFAULT_MAX_REDIRECTS;
  const signal = AbortSignal.timeout(timeoutMs);

  let currentUrl = url;
  for (let redirects = 0; ; redirects += 1) {
    await assertPublicHttpsUrl(currentUrl, lookupImpl);
    signal.throwIfAborted();

    const response = await fetchImpl(currentUrl, {
      headers,
      signal,
      redirect: "manual",
    });

    if (REDIRECT_STATUSES.has(response.status)) {
      const location = response.headers?.get?.("location") ?? null;
      await response.body?.cancel?.();

      if (!location) {
        throw new Error(`HTTP ${response.status} redirect missing Location header`);
      }
      if (redirects >= redirectLimit) {
        throw new Error(`Too many redirects (exceeded limit of ${redirectLimit})`);
      }

      try {
        currentUrl = new URL(location, currentUrl).toString();
      } catch {
        throw new Error(`Invalid redirect Location header: ${location}`);
      }
      continue;
    }

    if (!response.ok) {
      await response.body?.cancel?.();
      throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
    }

    return response;
  }
}

export async function fetchTextWithTimeout(
  url: string,
  options: FetchOptions = {},
): Promise<string> {
  const response = await fetchResponseWithTimeout(url, options);
  return options.maxBytes !== undefined
    ? readTextWithLimit(response, options.maxBytes)
    : response.text();
}

export async function fetchJsonWithTimeout(
  url: string,
  options: FetchOptions = {},
): Promise<unknown> {
  const response = await fetchResponseWithTimeout(url, options);
  if (options.maxBytes !== undefined) {
    const text = await readTextWithLimit(response, options.maxBytes);
    return JSON.parse(text) as unknown;
  }
  return response.json();
}
