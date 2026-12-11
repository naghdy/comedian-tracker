import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { SEED_SHOWS } from "../src/lib/seedData";
import { KEY } from "../src/lib/storage";
import type { Show } from "../src/types";

const DEFAULT_SITE_URL = "https://comediantracker.com/";
const DEFAULT_MAX_ATTEMPTS = 5;
const DEFAULT_DELAY_MS = 10_000;
const DEFAULT_TIMEOUT_MS = 15_000;

export function normalizeBaseUrl(url: string): string {
  return url.endsWith("/") ? url : `${url}/`;
}

/**
 * Extracts the `./assets/*.js` module script `src` from built `index.html`.
 */
export function extractModuleScriptSrc(html: string): string | null {
  const scriptTagRe = /<script\b[^>]*>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptTagRe.exec(html)) !== null) {
    const tag = match[0];
    if (!/\btype\s*=\s*["']module["']/i.test(tag)) continue;
    const srcMatch = tag.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (!srcMatch) continue;
    const src = srcMatch[1];
    if (/(?:^|\/)assets\/[^"'?]+\.js$/i.test(src)) {
      return src;
    }
  }
  return null;
}

/**
 * Deterministically picks the first and last show ID for each comedian present
 * in `shows`, preserving roster/seed coverage without scanning every show.
 */
export function selectSampleShowIds(shows: readonly Pick<Show, "id" | "comedianId">[]): string[] {
  const byComedian = new Map<string, string[]>();
  for (const show of shows) {
    const list = byComedian.get(show.comedianId);
    if (list) {
      list.push(show.id);
    } else {
      byComedian.set(show.comedianId, [show.id]);
    }
  }

  const sample: string[] = [];
  const seen = new Set<string>();
  for (const comedianId of [...byComedian.keys()].sort((a, b) => a.localeCompare(b))) {
    const ids = byComedian.get(comedianId)!;
    const picks = [ids[0], ids[ids.length - 1]];
    for (const id of picks) {
      if (id && !seen.has(id)) {
        seen.add(id);
        sample.push(id);
      }
    }
  }
  return sample;
}

export type VerifyOnceOptions = {
  siteUrl: string;
  expectedKey: string;
  expectedShowIds: readonly string[];
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

export type VerifyResult = {
  ok: boolean;
  bundleUrl?: string;
  errors: string[];
};

export async function verifyOnce(options: VerifyOnceOptions): Promise<VerifyResult> {
  const {
    siteUrl,
    expectedKey,
    expectedShowIds,
    fetchImpl = fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = options;
  const baseUrl = normalizeBaseUrl(siteUrl);
  const errors: string[] = [];
  let bundleUrl: string | undefined;

  const fetchWithTimeout = async (url: string) =>
    fetchImpl(url, {
      headers: { "Cache-Control": "no-cache" },
      signal: AbortSignal.timeout(timeoutMs),
    });

  // 1. Fetch index.html and its referenced ./assets/*.js module bundle.
  try {
    const indexRes = await fetchWithTimeout(baseUrl);
    if (indexRes.status !== 200) {
      errors.push(`GET ${baseUrl} returned HTTP ${indexRes.status} (expected 200)`);
    } else {
      const html = await indexRes.text();
      const scriptSrc = extractModuleScriptSrc(html);
      if (!scriptSrc) {
        errors.push(`Could not find a <script type="module" src="./assets/*.js"> tag in ${baseUrl}`);
      } else {
        bundleUrl = new URL(scriptSrc, baseUrl).toString();
        const bundleRes = await fetchWithTimeout(bundleUrl);
        if (bundleRes.status !== 200) {
          errors.push(`GET ${bundleUrl} returned HTTP ${bundleRes.status} (expected 200)`);
        } else {
          const bundleText = await bundleRes.text();
          if (!bundleText.includes(expectedKey)) {
            errors.push(
              `Live bundle ${bundleUrl} does not contain storage key "${expectedKey}"`,
            );
          }
          const missingIds = expectedShowIds.filter((id) => !bundleText.includes(id));
          if (missingIds.length > 0) {
            errors.push(
              `Live bundle ${bundleUrl} is missing ${missingIds.length} expected show ID(s): ${missingIds.join(", ")}`,
            );
          }
        }
      }
    }
  } catch (err) {
    errors.push(
      `Failed fetching ${baseUrl} or its JS bundle: ${err instanceof Error ? err.message : String(err)}`,
    );
  }

  // 2. Check /comedians/ and /sitemap.xml return HTTP 200.
  for (const route of ["comedians/", "sitemap.xml"]) {
    const routeUrl = new URL(route, baseUrl).toString();
    try {
      const res = await fetchWithTimeout(routeUrl);
      if (res.status !== 200) {
        errors.push(`GET ${routeUrl} returned HTTP ${res.status} (expected 200)`);
      }
    } catch (err) {
      errors.push(
        `Failed fetching ${routeUrl}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  return { ok: errors.length === 0, bundleUrl, errors };
}

export type VerifyDeployOptions = VerifyOnceOptions & {
  maxAttempts?: number;
  delayMs?: number;
  sleep?: (ms: number) => Promise<void>;
  log?: (message: string) => void;
};

const defaultSleep = (ms: number) =>
  new Promise<void>((resolvePromise) => setTimeout(resolvePromise, ms));

export async function verifyDeploy(options: VerifyDeployOptions): Promise<VerifyResult> {
  const {
    maxAttempts = DEFAULT_MAX_ATTEMPTS,
    delayMs = DEFAULT_DELAY_MS,
    sleep = defaultSleep,
    log = console.log,
    ...onceOptions
  } = options;

  let lastResult: VerifyResult = { ok: false, errors: ["No verification attempts ran"] };

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    log(
      `[verify-deploy] Attempt ${attempt}/${maxAttempts}: checking ${normalizeBaseUrl(onceOptions.siteUrl)} (key="${onceOptions.expectedKey}", sample=${onceOptions.expectedShowIds.length} show IDs)`,
    );
    lastResult = await verifyOnce(onceOptions);
    if (lastResult.ok) {
      log(
        `[verify-deploy] Passed on attempt ${attempt}/${maxAttempts}: bundle ${lastResult.bundleUrl}, /comedians/, and /sitemap.xml verified.`,
      );
      return lastResult;
    }

    log(
      `[verify-deploy] Attempt ${attempt}/${maxAttempts} failed with ${lastResult.errors.length} issue(s):`,
    );
    for (const error of lastResult.errors) {
      log(`  - ${error}`);
    }

    if (attempt < maxAttempts) {
      log(`[verify-deploy] Waiting ${delayMs}ms before retry...`);
      await sleep(delayMs);
    }
  }

  return lastResult;
}

function parseArgUrl(argv: readonly string[]): string | undefined {
  const idx = argv.indexOf("--url");
  if (idx >= 0 && argv[idx + 1]) return argv[idx + 1];
  const prefixed = argv.find((arg) => arg.startsWith("--url="));
  if (prefixed) return prefixed.slice("--url=".length);
  return undefined;
}

async function main() {
  const siteUrl =
    parseArgUrl(process.argv.slice(2)) ||
    process.env.SITE_URL ||
    DEFAULT_SITE_URL;
  const maxAttempts = Number(process.env.VERIFY_MAX_ATTEMPTS) || DEFAULT_MAX_ATTEMPTS;
  const delayMs = Number(process.env.VERIFY_DELAY_MS) || DEFAULT_DELAY_MS;
  const expectedShowIds = selectSampleShowIds(SEED_SHOWS);

  const result = await verifyDeploy({
    siteUrl,
    expectedKey: KEY,
    expectedShowIds,
    maxAttempts,
    delayMs,
  });

  if (!result.ok) {
    console.error("Post-deploy verification failed after all attempts.");
    process.exit(1);
  }
}

const isDirectRun =
  process.argv[1] !== undefined &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  main().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
