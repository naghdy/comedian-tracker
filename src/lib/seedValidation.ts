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

export type FetchOptions = {
  headers?: Record<string, string>;
  timeoutMs?: number;
  maxBytes?: number;
  fetchImpl?: typeof fetch;
};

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

export async function fetchTextWithTimeout(
  url: string,
  { headers, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, maxBytes, fetchImpl = fetch }: FetchOptions = {},
): Promise<string> {
  const response = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  return maxBytes !== undefined ? readTextWithLimit(response, maxBytes) : response.text();
}

export async function fetchJsonWithTimeout(
  url: string,
  { headers, timeoutMs = DEFAULT_FETCH_TIMEOUT_MS, maxBytes, fetchImpl = fetch }: FetchOptions = {},
): Promise<unknown> {
  const response = await fetchImpl(url, {
    headers,
    signal: AbortSignal.timeout(timeoutMs),
  });
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} ${response.statusText}`.trim());
  }
  if (maxBytes !== undefined) {
    const text = await readTextWithLimit(response, maxBytes);
    return JSON.parse(text) as unknown;
  }
  return response.json();
}
