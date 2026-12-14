import type { Comedian, Show } from "../types";
import { safeHttpUrl } from "./safeUrl";
import type { NamedShowSeedBundle } from "./seedData";

export type AuditScope = "tickets" | "tours" | "venues";

export const ALL_AUDIT_SCOPES: readonly AuditScope[] = ["tickets", "tours", "venues"];

export type LinkBucket = "ok" | "bot_blocked" | "hard_failure";

export type VenuePageEntry = {
  comedianId: string;
  url: string;
  title: string;
  venue: string;
  city: string;
  region?: string;
  country?: string;
};

export type UrlSourceRef = {
  scope: AuditScope;
  file: string;
  comedianId: string;
  comedianName: string;
  showId?: string;
  date?: string;
  venue?: string;
  city?: string;
};

export type AuditTarget = {
  rawUrl: string;
  normalizedUrl?: string;
  host?: string;
  sources: UrlSourceRef[];
};

export type LinkProbeResult = {
  url: string;
  rawUrl: string;
  finalUrl?: string;
  host?: string;
  bucket: LinkBucket;
  status?: number;
  method?: "HEAD" | "GET";
  redirectCount: number;
  reason: string;
  durationMs: number;
  sources: UrlSourceRef[];
};

export type StaleVenueTarget = {
  comedianId: string;
  comedianName: string;
  url: string;
  venue: string;
  city: string;
  region?: string;
  country?: string;
  file: string;
  isHardcodedEventPath: boolean;
  matchedShowCount: number;
  upcomingShowCount: number;
  latestShowDate?: string;
  reason: string;
};

export type LinkAuditSummary = {
  totalUrls: number;
  ok: number;
  bot_blocked: number;
  hard_failure: number;
  stale_target: number;
};

export type LinkAuditReport = {
  generatedAt: string;
  today: string;
  scopes: AuditScope[];
  summary: LinkAuditSummary;
  results: LinkProbeResult[];
  staleTargets: StaleVenueTarget[];
};

export const DEFAULT_AUDIT_TIMEOUT_MS = 10_000;
export const DEFAULT_MAX_REDIRECTS = 5;
export const DEFAULT_GLOBAL_CONCURRENCY = 8;
export const DEFAULT_PER_DOMAIN_CONCURRENCY = 1;
export const DEFAULT_PER_DOMAIN_DELAY_MS = 350;
export const DEFAULT_MAX_RETRIES = 1;
export const DEFAULT_RETRY_DELAY_MS = 500;
export const DEFAULT_AUDIT_USER_AGENT =
  "comedian-tracker/1.0 (link-health-audit; +https://github.com/naghdy/comedian-tracker)";

export const AUDIT_ISSUE_MARKER = "<!-- link-health-audit -->";

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const HEAD_FALLBACK_STATUSES = new Set([405, 501]);
const HARDCODED_EVENT_PATH_RE = /\/events\/\d+(?:\/|$|\?)/i;

const BOT_CHALLENGE_BODY_MARKERS = [
  "just a moment...",
  "attention required! | cloudflare",
  "cf-browser-verification",
  "pardon our interruption",
  "captcha-delivery.com",
  "perimeterx",
  "_pxcaptcha",
  "datadome",
  "enable javascript and cookies to continue",
];

export type CollectTargetsOptions = {
  showBundles: NamedShowSeedBundle[];
  comedians: Comedian[];
  venuePages: VenuePageEntry[];
  today: string;
  scopes?: readonly AuditScope[];
  comediansFile?: string;
  venuePagesFile?: string;
};

export function collectAuditTargets({
  showBundles,
  comedians,
  venuePages,
  today,
  scopes = ALL_AUDIT_SCOPES,
  comediansFile = "data/comedians.json",
  venuePagesFile = "data/venue-pages.json",
}: CollectTargetsOptions): AuditTarget[] {
  const scopeSet = new Set<AuditScope>(scopes);
  const comedianNames = new Map<string, string>(comedians.map((c) => [c.id, c.name]));
  const byKey = new Map<string, AuditTarget>();

  const addEntry = (rawUrl: string, ref: UrlSourceRef) => {
    const normalizedUrl = safeHttpUrl(rawUrl);
    const key = normalizedUrl ? `valid:${normalizedUrl}` : `invalid:${rawUrl.trim()}`;
    const existing = byKey.get(key);
    if (existing) {
      existing.sources.push(ref);
      return;
    }
    let host: string | undefined;
    if (normalizedUrl) {
      try {
        host = new URL(normalizedUrl).hostname.toLowerCase();
      } catch {
        host = undefined;
      }
    }
    byKey.set(key, {
      rawUrl,
      normalizedUrl,
      host,
      sources: [ref],
    });
  };

  if (scopeSet.has("tickets")) {
    for (const { file, bundle } of showBundles) {
      for (const show of bundle.shows) {
        if (!show.date || show.date < today) continue;
        if (typeof show.ticketUrl !== "string") continue;
        if (show.ticketUrl.trim() === "") continue;
        addEntry(show.ticketUrl, {
          scope: "tickets",
          file,
          comedianId: show.comedianId,
          comedianName: comedianNames.get(show.comedianId) ?? show.comedianId,
          showId: show.id,
          date: show.date,
          venue: show.venue,
          city: show.city,
        });
      }
    }
  }

  if (scopeSet.has("tours")) {
    for (const comedian of comedians) {
      if (typeof comedian.tourUrl !== "string") continue;
      if (comedian.tourUrl.trim() === "") continue;
      addEntry(comedian.tourUrl, {
        scope: "tours",
        file: comediansFile,
        comedianId: comedian.id,
        comedianName: comedian.name,
      });
    }
  }

  if (scopeSet.has("venues")) {
    for (const page of venuePages) {
      addEntry(typeof page.url === "string" ? page.url : "", {
        scope: "venues",
        file: venuePagesFile,
        comedianId: page.comedianId,
        comedianName: comedianNames.get(page.comedianId) ?? page.comedianId,
        venue: page.venue,
        city: page.city,
      });
    }
  }

  return [...byKey.values()];
}

export function isHardcodedEventPath(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return HARDCODED_EVENT_PATH_RE.test(parsed.pathname);
  } catch {
    return HARDCODED_EVENT_PATH_RE.test(rawUrl);
  }
}

export type DetectStaleVenuesOptions = {
  venuePages: VenuePageEntry[];
  shows: Show[];
  comedians: Comedian[];
  today: string;
  venuePagesFile?: string;
};

export function detectStaleVenueTargets({
  venuePages,
  shows,
  comedians,
  today,
  venuePagesFile = "data/venue-pages.json",
}: DetectStaleVenuesOptions): StaleVenueTarget[] {
  const comedianNames = new Map<string, string>(comedians.map((c) => [c.id, c.name]));
  const stale: StaleVenueTarget[] = [];

  for (const page of venuePages) {
    const normalizedPageUrl = safeHttpUrl(page.url);
    const pageVenueLower = page.venue.trim().toLowerCase();
    const pageCityLower = page.city.trim().toLowerCase();

    const matched = shows.filter((show) => {
      if (normalizedPageUrl && show.ticketUrl) {
        const normalizedShowUrl = safeHttpUrl(show.ticketUrl);
        if (normalizedShowUrl && normalizedShowUrl === normalizedPageUrl) {
          return true;
        }
      }
      return (
        show.comedianId === page.comedianId &&
        show.venue.trim().toLowerCase() === pageVenueLower &&
        show.city.trim().toLowerCase() === pageCityLower
      );
    });

    const upcoming = matched.filter((show) => show.date >= today);
    if (upcoming.length > 0) continue;

    let latestShowDate: string | undefined;
    for (const show of matched) {
      if (!latestShowDate || show.date > latestShowDate) {
        latestShowDate = show.date;
      }
    }

    const hardcoded = isHardcodedEventPath(page.url);
    const reason =
      matched.length === 0
        ? "No matching shows in committed seed data"
        : `All ${matched.length} matched show(s) are in the past (latest: ${latestShowDate})`;

    stale.push({
      comedianId: page.comedianId,
      comedianName: comedianNames.get(page.comedianId) ?? page.comedianId,
      url: page.url,
      venue: page.venue,
      city: page.city,
      region: page.region,
      country: page.country,
      file: venuePagesFile,
      isHardcodedEventPath: hardcoded,
      matchedShowCount: matched.length,
      upcomingShowCount: 0,
      latestShowDate,
      reason: hardcoded ? `${reason}; hardcoded /events/<id> path` : reason,
    });
  }

  return stale;
}

function getHeader(response: Response, name: string): string | null {
  try {
    return response.headers?.get?.(name) ?? null;
  } catch {
    return null;
  }
}

export function hasBotChallengeHeaders(response: Response): boolean {
  const cfMitigated = getHeader(response, "cf-mitigated")?.toLowerCase() ?? "";
  if (cfMitigated.includes("challenge")) return true;
  if (getHeader(response, "x-datadome-cid")) return true;
  if (getHeader(response, "x-px-blocked") || getHeader(response, "x-perimeterx")) return true;
  const server = getHeader(response, "server")?.toLowerCase() ?? "";
  if (
    (response.status === 403 || response.status === 429 || response.status === 503 || response.status === 202) &&
    (server.includes("datadome") || server.includes("perimeterx"))
  ) {
    return true;
  }
  return false;
}

export function hasBotChallengeBody(snippet: string): boolean {
  const lower = snippet.toLowerCase();
  return BOT_CHALLENGE_BODY_MARKERS.some((marker) => lower.includes(marker));
}

async function readBodySnippet(response: Response, maxBytes = 8192): Promise<string> {
  if (!response.body) {
    try {
      const text = await response.text();
      return text.slice(0, maxBytes);
    } catch {
      return "";
    }
  }
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    await reader.cancel().catch(() => {});
  } catch {
    await reader.cancel().catch(() => {});
  } finally {
    reader.releaseLock();
  }
  const merged = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(merged);
}

async function cancelBody(response: Response): Promise<void> {
  try {
    await response.body?.cancel();
  } catch {
    // Ignore cancel errors on already-closed or synthetic mock responses.
  }
}

export function classifyStatus(
  status: number,
  { botChallenge = false }: { botChallenge?: boolean } = {},
): { bucket: LinkBucket; reason: string } {
  if (status >= 200 && status < 300) {
    if (botChallenge) {
      return { bucket: "bot_blocked", reason: `HTTP ${status} (bot challenge)` };
    }
    return { bucket: "ok", reason: `HTTP ${status}` };
  }
  if (status === 403 || status === 429) {
    return { bucket: "bot_blocked", reason: `HTTP ${status}` };
  }
  if (botChallenge) {
    return { bucket: "bot_blocked", reason: `HTTP ${status} (bot challenge)` };
  }
  return { bucket: "hard_failure", reason: `HTTP ${status}` };
}

function describeNetworkError(error: unknown): string {
  if (error instanceof Error) {
    if (error.name === "TimeoutError" || error.name === "AbortError") {
      return `Request timeout: ${error.message}`;
    }
    const cause = (error as Error & { cause?: unknown }).cause;
    if (cause && typeof cause === "object") {
      const code = (cause as { code?: unknown }).code;
      const msg = (cause as { message?: unknown }).message;
      if (typeof code === "string" && typeof msg === "string") {
        return `${code}: ${msg}`;
      }
      if (typeof code === "string") {
        return `${code}: ${error.message}`;
      }
    }
    return error.message || error.name;
  }
  return String(error);
}

export type ProbeOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  maxRedirects?: number;
  maxRetries?: number;
  retryDelayMs?: number;
  userAgent?: string;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolve) => {
    setTimeout(resolve, ms);
  });

async function probeOnce(
  startUrl: string,
  {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_AUDIT_TIMEOUT_MS,
    maxRedirects = DEFAULT_MAX_REDIRECTS,
    userAgent = DEFAULT_AUDIT_USER_AGENT,
  }: ProbeOptions,
): Promise<{
  bucket: LinkBucket;
  status?: number;
  method: "HEAD" | "GET";
  finalUrl: string;
  redirectCount: number;
  reason: string;
  retryable: boolean;
}> {
  let currentUrl = startUrl;
  let method: "HEAD" | "GET" = "HEAD";
  let redirectCount = 0;
  const visited = new Set<string>([currentUrl]);

  while (true) {
    let response: Response;
    try {
      response = await fetchImpl(currentUrl, {
        method,
        redirect: "manual",
        headers: {
          "User-Agent": userAgent,
          Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (error) {
      return {
        bucket: "hard_failure",
        method,
        finalUrl: currentUrl,
        redirectCount,
        reason: describeNetworkError(error),
        retryable: true,
      };
    }

    const status = response.status;

    if (method === "HEAD" && HEAD_FALLBACK_STATUSES.has(status)) {
      await cancelBody(response);
      method = "GET";
      continue;
    }

    if (REDIRECT_STATUSES.has(status)) {
      const location = getHeader(response, "location");
      await cancelBody(response);
      if (!location) {
        return {
          bucket: "hard_failure",
          status,
          method,
          finalUrl: currentUrl,
          redirectCount,
          reason: `HTTP ${status} without Location header`,
          retryable: false,
        };
      }
      if (redirectCount >= maxRedirects) {
        return {
          bucket: "hard_failure",
          status,
          method,
          finalUrl: currentUrl,
          redirectCount,
          reason: `Too many redirects (>${maxRedirects})`,
          retryable: false,
        };
      }
      let resolved: string | undefined;
      try {
        resolved = safeHttpUrl(new URL(location, currentUrl).href);
      } catch {
        resolved = undefined;
      }
      if (!resolved) {
        return {
          bucket: "hard_failure",
          status,
          method,
          finalUrl: currentUrl,
          redirectCount,
          reason: `Invalid redirect target: ${location}`,
          retryable: false,
        };
      }
      if (visited.has(resolved)) {
        return {
          bucket: "hard_failure",
          status,
          method,
          finalUrl: resolved,
          redirectCount: redirectCount + 1,
          reason: "Redirect loop detected",
          retryable: false,
        };
      }
      visited.add(resolved);
      currentUrl = resolved;
      redirectCount += 1;
      continue;
    }

    let botChallenge = hasBotChallengeHeaders(response);
    if (!botChallenge && method === "GET" && (status === 503 || status === 202)) {
      const snippet = await readBodySnippet(response);
      botChallenge = hasBotChallengeBody(snippet);
    } else {
      await cancelBody(response);
    }

    const classified = classifyStatus(status, { botChallenge });
    const retryable = classified.bucket === "hard_failure" && status >= 500;
    return {
      bucket: classified.bucket,
      status,
      method,
      finalUrl: currentUrl,
      redirectCount,
      reason: classified.reason,
      retryable,
    };
  }
}

export async function probeTarget(
  target: AuditTarget,
  options: ProbeOptions = {},
): Promise<LinkProbeResult> {
  const now = options.now ?? Date.now;
  const sleep = options.sleep ?? defaultSleep;
  const maxRetries = options.maxRetries ?? DEFAULT_MAX_RETRIES;
  const retryDelayMs = options.retryDelayMs ?? DEFAULT_RETRY_DELAY_MS;
  const startedAt = now();

  if (!target.normalizedUrl) {
    return {
      url: target.rawUrl,
      rawUrl: target.rawUrl,
      host: target.host,
      bucket: "hard_failure",
      redirectCount: 0,
      reason: "Invalid or non-HTTP(S) URL",
      durationMs: Math.max(0, now() - startedAt),
      sources: target.sources,
    };
  }

  let attempt = 0;
  let last = await probeOnce(target.normalizedUrl, options);
  while (last.retryable && attempt < maxRetries) {
    attempt += 1;
    if (retryDelayMs > 0) {
      await sleep(retryDelayMs * attempt);
    }
    last = await probeOnce(target.normalizedUrl, options);
  }

  return {
    url: target.normalizedUrl,
    rawUrl: target.rawUrl,
    finalUrl: last.finalUrl,
    host: target.host,
    bucket: last.bucket,
    status: last.status,
    method: last.method,
    redirectCount: last.redirectCount,
    reason: last.reason,
    durationMs: Math.max(0, now() - startedAt),
    sources: target.sources,
  };
}

export type RunLinkAuditOptions = ProbeOptions & {
  showBundles: NamedShowSeedBundle[];
  comedians: Comedian[];
  venuePages: VenuePageEntry[];
  today?: string;
  scopes?: readonly AuditScope[];
  globalConcurrency?: number;
  perDomainConcurrency?: number;
  perDomainDelayMs?: number;
};

type HostLimiterState = {
  inFlight: number;
  lastCompletedAt: number;
  waiters: Array<() => void>;
};

export async function probeTargetsWithThrottling(
  targets: AuditTarget[],
  {
    globalConcurrency = DEFAULT_GLOBAL_CONCURRENCY,
    perDomainConcurrency = DEFAULT_PER_DOMAIN_CONCURRENCY,
    perDomainDelayMs = DEFAULT_PER_DOMAIN_DELAY_MS,
    sleep = defaultSleep,
    now = Date.now,
    ...probeOpts
  }: ProbeOptions & {
    globalConcurrency?: number;
    perDomainConcurrency?: number;
    perDomainDelayMs?: number;
  } = {},
): Promise<LinkProbeResult[]> {
  const maxGlobal = Math.max(1, Math.floor(globalConcurrency));
  const maxPerHost = Math.max(1, Math.floor(perDomainConcurrency));
  const hostStates = new Map<string, HostLimiterState>();

  const getHostState = (host: string): HostLimiterState => {
    let state = hostStates.get(host);
    if (!state) {
      state = { inFlight: 0, lastCompletedAt: -Infinity, waiters: [] };
      hostStates.set(host, state);
    }
    return state;
  };

  const acquireHost = async (host: string): Promise<void> => {
    const state = getHostState(host);
    if (state.inFlight >= maxPerHost) {
      await new Promise<void>((resolve) => {
        state.waiters.push(resolve);
      });
    }
    state.inFlight += 1;
    if (perDomainDelayMs > 0 && Number.isFinite(state.lastCompletedAt)) {
      const elapsed = now() - state.lastCompletedAt;
      const remaining = perDomainDelayMs - elapsed;
      if (remaining > 0) {
        await sleep(remaining);
      }
    }
  };

  const releaseHost = (host: string): void => {
    const state = getHostState(host);
    state.inFlight = Math.max(0, state.inFlight - 1);
    state.lastCompletedAt = now();
    const next = state.waiters.shift();
    if (next) next();
  };

  const results: LinkProbeResult[] = new Array(targets.length);
  let nextIndex = 0;

  const worker = async () => {
    while (true) {
      const idx = nextIndex;
      if (idx >= targets.length) return;
      nextIndex += 1;

      const target = targets[idx];
      if (!target.normalizedUrl || !target.host) {
        results[idx] = await probeTarget(target, { ...probeOpts, sleep, now });
        continue;
      }

      await acquireHost(target.host);
      try {
        results[idx] = await probeTarget(target, { ...probeOpts, sleep, now });
      } finally {
        releaseHost(target.host);
      }
    }
  };

  const workerCount = Math.min(maxGlobal, Math.max(1, targets.length));
  await Promise.all(Array.from({ length: workerCount }, () => worker()));
  return results;
}

export async function runLinkAudit({
  showBundles,
  comedians,
  venuePages,
  today = new Date().toISOString().slice(0, 10),
  scopes = ALL_AUDIT_SCOPES,
  ...probeOptions
}: RunLinkAuditOptions): Promise<LinkAuditReport> {
  const normalizedScopes = [...new Set<AuditScope>(scopes)];
  const targets = collectAuditTargets({
    showBundles,
    comedians,
    venuePages,
    today,
    scopes: normalizedScopes,
  });

  const results = await probeTargetsWithThrottling(targets, probeOptions);

  const allShows = showBundles.flatMap((entry) => entry.bundle.shows);
  const staleTargets = normalizedScopes.includes("venues")
    ? detectStaleVenueTargets({
        venuePages,
        shows: allShows,
        comedians,
        today,
      })
    : [];

  let ok = 0;
  let bot_blocked = 0;
  let hard_failure = 0;
  for (const result of results) {
    if (result.bucket === "ok") ok += 1;
    else if (result.bucket === "bot_blocked") bot_blocked += 1;
    else hard_failure += 1;
  }

  return {
    generatedAt: new Date().toISOString(),
    today,
    scopes: normalizedScopes,
    summary: {
      totalUrls: results.length,
      ok,
      bot_blocked,
      hard_failure,
      stale_target: staleTargets.length,
    },
    results,
    staleTargets,
  };
}

export function hasActionableIssues(report: LinkAuditReport): boolean {
  return report.summary.hard_failure > 0 || report.summary.stale_target > 0;
}

function escapePipe(value: string): string {
  return value.replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
}

function formatSourceDetails(sources: UrlSourceRef[]): {
  comedians: string;
  showIds: string;
  files: string;
} {
  const comedians = [...new Set(sources.map((s) => s.comedianName))].sort().join(", ");
  const showIds = [...new Set(sources.map((s) => s.showId).filter((id): id is string => Boolean(id)))].sort();
  const files = [...new Set(sources.map((s) => s.file))].sort().join(", ");
  return {
    comedians: comedians || "—",
    showIds: showIds.length > 0 ? showIds.map((id) => `\`${id}\``).join(", ") : "—",
    files: files ? files.split(", ").map((f) => `\`${f}\``).join(", ") : "—",
  };
}

export function formatAuditMarkdown(report: LinkAuditReport): string {
  const lines: string[] = [];
  lines.push("# Link-Health Audit Report");
  lines.push("");
  lines.push(`- **Audit date:** \`${report.today}\``);
  lines.push(`- **Generated at:** \`${report.generatedAt}\``);
  lines.push(`- **Scopes:** ${report.scopes.map((s) => `\`${s}\``).join(", ")}`);
  lines.push("");
  lines.push("## Summary");
  lines.push("");
  lines.push("| Bucket | Count | Actionable |");
  lines.push("| --- | ---: | --- |");
  lines.push(`| \`ok\` | ${report.summary.ok} | No |`);
  lines.push(`| \`bot_blocked\` | ${report.summary.bot_blocked} | No (informational) |`);
  lines.push(`| \`hard_failure\` | ${report.summary.hard_failure} | Yes |`);
  lines.push(`| \`stale_target\` | ${report.summary.stale_target} | Yes |`);
  lines.push(`| **Total URLs checked** | **${report.summary.totalUrls}** | — |`);
  lines.push("");

  const hardFailures = report.results.filter((r) => r.bucket === "hard_failure");
  lines.push(`## Hard Failures (${hardFailures.length})`);
  lines.push("");
  if (hardFailures.length === 0) {
    lines.push("No confirmed hard failures detected.");
  } else {
    lines.push("| URL | Status / Reason | Comedians | Show IDs | Source Files |");
    lines.push("| --- | --- | --- | --- | --- |");
    for (const item of hardFailures) {
      const details = formatSourceDetails(item.sources);
      lines.push(
        `| ${escapePipe(item.url)} | ${escapePipe(item.reason)} | ${escapePipe(details.comedians)} | ${escapePipe(details.showIds)} | ${escapePipe(details.files)} |`,
      );
    }
  }
  lines.push("");

  lines.push(`## Stale Venue Targets (${report.staleTargets.length})`);
  lines.push("");
  if (report.staleTargets.length === 0) {
    lines.push("No stale targets detected in `data/venue-pages.json`.");
  } else {
    lines.push("| Comedian | Venue | URL | Hardcoded `/events/<id>` | Latest Show | Details |");
    lines.push("| --- | --- | --- | --- | --- | --- |");
    for (const target of report.staleTargets) {
      lines.push(
        `| ${escapePipe(target.comedianName)} | ${escapePipe(`${target.venue} (${target.city})`)} | ${escapePipe(target.url)} | ${target.isHardcodedEventPath ? "Yes" : "No"} | ${target.latestShowDate ?? "None"} | ${escapePipe(target.reason)} |`,
      );
    }
  }
  lines.push("");

  const botBlocked = report.results.filter((r) => r.bucket === "bot_blocked");
  lines.push(`## Bot-Blocked Hosts (Informational, ${botBlocked.length})`);
  lines.push("");
  if (botBlocked.length === 0) {
    lines.push("No bot-blocked responses observed.");
  } else {
    lines.push(
      "These hosts returned `403`, `429`, or a bot-challenge page to automated requests. They are tracked for visibility and do not fail CI or open alerts on their own.",
    );
    lines.push("");
    const byHost = new Map<string, { count: number; reasons: Set<string> }>();
    for (const item of botBlocked) {
      const host = item.host ?? "(unknown)";
      const entry = byHost.get(host) ?? { count: 0, reasons: new Set<string>() };
      entry.count += 1;
      entry.reasons.add(item.reason);
      byHost.set(host, entry);
    }
    lines.push("| Host | Blocked URLs | Observed Responses |");
    lines.push("| --- | ---: | --- |");
    for (const [host, info] of [...byHost.entries()].sort((a, b) => b[1].count - a[1].count || a[0].localeCompare(b[0]))) {
      lines.push(`| \`${escapePipe(host)}\` | ${info.count} | ${escapePipe([...info.reasons].sort().join(", "))} |`);
    }
  }
  lines.push("");

  return lines.join("\n");
}

export function formatAuditIssueBody(report: LinkAuditReport, runUrl?: string): string {
  const lines: string[] = [AUDIT_ISSUE_MARKER];
  lines.push(formatAuditMarkdown(report).trimEnd());
  lines.push("");
  lines.push("---");
  if (runUrl) {
    lines.push(`Workflow run: ${runUrl}`);
  }
  lines.push(
    "This rolling issue is managed automatically by `.github/workflows/link-health.yml`. See `docs/OPERATIONS.md` for triage steps. Do not auto-edit seed JSON without verifying the comedian's official source and bumping the `localStorage` seed key.",
  );
  lines.push("");
  return lines.join("\n");
}
