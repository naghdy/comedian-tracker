import { useEffect, useState } from "react";
import type { Comedian, Show, StoredState } from "../types";
import { todayISO } from "./filters";
import { mergeShows } from "./lookupShows";
import { namesMatch } from "./names";
import { safeHttpUrl } from "./safeUrl";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";

export const DELTA_KEY = "comedian-tracker:user-shows";
export const SAVED_SHOWS_KEY = "comedian-tracker:saved-shows";
export const VISIT_KEY = "comedian-tracker:visit";
export const LEGACY_KEYS = [
  "comedian-tracker:v26",
  "comedian-tracker:v25",
  "comedian-tracker:v24",
  "comedian-tracker:v23",
  "comedian-tracker:v22",
  "comedian-tracker:v21",
  "comedian-tracker:v20",
  "comedian-tracker:v19",
  "comedian-tracker:v18",
  "comedian-tracker:v17",
  "comedian-tracker:v16",
  "comedian-tracker:v15",
  "comedian-tracker:v14",
  "comedian-tracker:v13",
  "comedian-tracker:v12",
  "comedian-tracker:v11",
  "comedian-tracker:v10",
  "comedian-tracker:v9",
  "comedian-tracker:v8",
  "comedian-tracker:v7",
  "comedian-tracker:v6",
  "comedian-tracker:v5",
  "comedian-tracker:v4",
] as const;

const LEGACY_KEY_PATTERN = /^comedian-tracker:v\d+$/;
const ISO_DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const VALID_SOURCES = new Set(["listed", "sample", "user", "lookup"]);

const STALE_TOUR_URLS = [
  "https://www.ticketmaster.com/jeff-arcuri-tickets/artist/2569710",
  "https://www.ticketmaster.com/dave-chappelle-tickets/artist/803682",
  "https://www.jeffarcuri.com",
  "https://www.jeffarcuri.com/shows",
  "https://theandrewschulz.com",
];

const seed: StoredState = {
  comedians: SEED_COMEDIANS,
  shows: SEED_SHOWS,
  savedShowIds: [],
  seenShowIds: SEED_SHOWS.map((show) => show.id),
};

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === "string";
}

function isOptionalFiniteNumber(value: unknown): value is number | undefined {
  return (
    value === undefined ||
    (typeof value === "number" && Number.isFinite(value))
  );
}

export function isValidShow(value: unknown): value is Show {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  if (
    !isNonEmptyString(item.id) ||
    !isNonEmptyString(item.comedianId) ||
    !isNonEmptyString(item.title) ||
    !isNonEmptyString(item.venue) ||
    !isNonEmptyString(item.city) ||
    typeof item.date !== "string" ||
    !ISO_DATE_PATTERN.test(item.date)
  ) {
    return false;
  }
  if (
    item.source !== undefined &&
    (typeof item.source !== "string" || !VALID_SOURCES.has(item.source))
  ) {
    return false;
  }
  if (
    !isOptionalString(item.region) ||
    !isOptionalString(item.country) ||
    !isOptionalString(item.time) ||
    !isOptionalString(item.ticketUrl) ||
    !isOptionalString(item.notes) ||
    (item.sample !== undefined && typeof item.sample !== "boolean") ||
    !isOptionalFiniteNumber(item.lat) ||
    !isOptionalFiniteNumber(item.lng)
  ) {
    return false;
  }
  return true;
}

function isValidComedian(value: unknown): value is Comedian {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const item = value as Record<string, unknown>;
  return isNonEmptyString(item.id) && isNonEmptyString(item.name);
}

export function isDeltaShow(show: Show): boolean {
  return show.source === "user" || show.source === "lookup";
}

function isSeedShow(show: Show): boolean {
  return !isDeltaShow(show);
}

function sanitizeSavedIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const id of ids) {
    if (typeof id === "string" && id && !seen.has(id)) {
      seen.add(id);
      clean.push(id);
    }
  }
  return clean;
}

function matchRoster(state: StoredState, seedComedian: Comedian) {
  return state.comedians.find(
    (item) =>
      item.id === seedComedian.id || namesMatch(item.name, seedComedian.name),
  );
}

function pickTourUrl(existing: string | undefined, seedUrl: string | undefined) {
  const safeExisting = safeHttpUrl(existing);
  const safeSeed = safeHttpUrl(seedUrl);
  if (!safeExisting) return safeSeed;
  const normalized = safeExisting.replace(/\/$/, "");
  if (STALE_TOUR_URLS.includes(normalized)) return safeSeed;
  return safeExisting;
}

export function hydrateSeedShows(
  state: Omit<StoredState, "savedShowIds"> & { savedShowIds?: string[] },
  today: string = todayISO(),
): StoredState {
  const priorIds = new Set<string>([
    ...(state.seenShowIds ?? []),
    ...state.shows.map((show) => show.id),
  ]);
  let comedians = [...state.comedians];
  let shows = [...state.shows];
  const savedShowIds = sanitizeSavedIds(state.savedShowIds);

  for (const seedComedian of seed.comedians) {
    const existing = matchRoster({ comedians, shows, savedShowIds }, seedComedian);
    const seedRows = seed.shows.filter((show) => show.comedianId === seedComedian.id);
    if (!existing) {
      comedians = [...comedians, seedComedian];
      shows = [...shows, ...seedRows];
      continue;
    }

    const remapped = seedRows.map((show) => ({
      ...show,
      comedianId: existing.id,
      id:
        existing.id === seedComedian.id
          ? show.id
          : show.id.replaceAll(seedComedian.id, existing.id),
    }));
    const kept = shows.filter((show) => {
      if (show.comedianId !== existing.id) return true;
      return isDeltaShow(show);
    });
    shows = mergeShows(kept, remapped);
    comedians = comedians.map((item) =>
      item.id === existing.id
        ? {
            ...item,
            tourUrl: pickTourUrl(item.tourUrl, seedComedian.tourUrl),
            notes: item.notes || seedComedian.notes,
            aliases: item.aliases?.length ? item.aliases : seedComedian.aliases,
          }
        : item,
    );
  }

  const newIds = new Set(
    shows
      .filter((show) => isSeedShow(show) && show.date >= today && !priorIds.has(show.id))
      .map((show) => show.id),
  );
  const seenShowIds = shows
    .filter((show) => !newIds.has(show.id))
    .map((show) => show.id);

  return {
    comedians,
    shows,
    savedShowIds,
    seenShowIds,
    lastVisitDate: today,
  };
}

/** @deprecated Use hydrateSeedShows */
export const hydrateJeffSeed = hydrateSeedShows;

/** Upcoming seed show IDs not yet in `state.seenShowIds`. */
export function newSeedShowIds(
  state: StoredState,
  today: string = todayISO(),
): string[] {
  if (!state.seenShowIds) return [];
  const seen = new Set(state.seenShowIds);
  return state.shows
    .filter((show) => isSeedShow(show) && show.date >= today && !seen.has(show.id))
    .map((show) => show.id);
}

/** Marks every current show as seen and records today's visit date. */
export function advanceSeenShows(
  state: StoredState,
  today: string = todayISO(),
): StoredState {
  return {
    ...state,
    seenShowIds: state.shows.map((show) => show.id),
    lastVisitDate: today,
  };
}

/**
 * On a later day, advance `seenShowIds` automatically so previously-flagged
 * shows do not stay marked new across separate visits.
 */
export function reconcileVisit(
  state: StoredState,
  today: string = todayISO(),
): StoredState {
  if (!state.seenShowIds) {
    return advanceSeenShows(state, today);
  }
  if (state.lastVisitDate && state.lastVisitDate < today) {
    return advanceSeenShows(state, today);
  }
  if (!state.lastVisitDate) {
    return { ...state, lastVisitDate: today };
  }
  return state;
}

export function parseState(raw: string | null): StoredState | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<StoredState> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.comedians) ||
      !Array.isArray(parsed.shows)
    ) {
      return null;
    }
    const next: StoredState = {
      comedians: parsed.comedians.filter(isValidComedian).map((comedian) => ({
        ...comedian,
        tourUrl: safeHttpUrl(comedian.tourUrl),
      })),
      shows: parsed.shows.filter(isValidShow).map((show) => ({
        ...show,
        ticketUrl: safeHttpUrl(show.ticketUrl),
      })),
      savedShowIds: sanitizeSavedIds(parsed.savedShowIds),
    };
    if (Array.isArray(parsed.seenShowIds)) {
      next.seenShowIds = parsed.seenShowIds.filter(
        (id): id is string => typeof id === "string",
      );
    }
    if (typeof parsed.lastVisitDate === "string") {
      next.lastVisitDate = parsed.lastVisitDate;
    }
    return next;
  } catch {
    return null;
  }
}

export function parseDeltaShows(raw: string | null): Show[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is Show => isValidShow(item) && isDeltaShow(item))
      .map((show) => ({
        ...show,
        ticketUrl: safeHttpUrl(show.ticketUrl),
      }));
  } catch {
    return [];
  }
}

export function parseSavedShowIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    return sanitizeSavedIds(JSON.parse(raw));
  } catch {
    return [];
  }
}

type VisitRecord = {
  seenShowIds: string[];
  lastVisitDate: string;
};

function parseVisitRecord(raw: string | null): VisitRecord | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<VisitRecord> | null;
    if (
      !parsed ||
      typeof parsed !== "object" ||
      !Array.isArray(parsed.seenShowIds) ||
      typeof parsed.lastVisitDate !== "string" ||
      !ISO_DATE_PATTERN.test(parsed.lastVisitDate)
    ) {
      return null;
    }
    return {
      seenShowIds: parsed.seenShowIds.filter(
        (id): id is string => typeof id === "string",
      ),
      lastVisitDate: parsed.lastVisitDate,
    };
  } catch {
    return null;
  }
}

function isQuotaExceededError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { name?: unknown; code?: unknown };
  return (
    err.name === "QuotaExceededError" ||
    err.name === "NS_ERROR_DOM_QUOTA_REACHED" ||
    err.code === 22 ||
    err.code === 1014
  );
}

// Storage can throw (private windows, blocked site data); the tracker still
// works from the seed in that case, it just won't remember changes.
function readKey(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeKey(key: string): void {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function evictLegacyKeys(): void {
  const keysToRemove = new Set<string>(LEGACY_KEYS);
  try {
    for (let i = 0; i < localStorage.length; i += 1) {
      const key = localStorage.key(i);
      if (key && LEGACY_KEY_PATTERN.test(key)) {
        keysToRemove.add(key);
      }
    }
  } catch {
    /* ignore */
  }
  for (const key of keysToRemove) {
    removeKey(key);
  }
}

export function writeKey(key: string, value: string): boolean {
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (error) {
    if (isQuotaExceededError(error)) {
      evictLegacyKeys();
      try {
        localStorage.setItem(key, value);
        return true;
      } catch {
        return false;
      }
    }
    return false;
  }
}

export function persistDeltaShows(shows: Show[]): boolean {
  const delta = shows.filter((show) => isValidShow(show) && isDeltaShow(show));
  if (delta.length === 0) {
    removeKey(DELTA_KEY);
    return true;
  }
  return writeKey(DELTA_KEY, JSON.stringify(delta));
}

export function persistSavedShowIds(ids: string[]): boolean {
  const clean = sanitizeSavedIds(ids);
  if (clean.length === 0) {
    removeKey(SAVED_SHOWS_KEY);
    return true;
  }
  return writeKey(SAVED_SHOWS_KEY, JSON.stringify(clean));
}

function persistVisitRecord(
  seenShowIds: string[] | undefined,
  lastVisitDate: string | undefined,
): void {
  if (!seenShowIds || !lastVisitDate) return;
  if (readKey(VISIT_KEY) === null) return;
  writeKey(VISIT_KEY, JSON.stringify({ seenShowIds, lastVisitDate }));
}

export function clearStoredUserShows(): void {
  removeKey(DELTA_KEY);
  removeKey(SAVED_SHOWS_KEY);
  removeKey(VISIT_KEY);
  evictLegacyKeys();
}

function extractLegacyDeltaShows(legacy: StoredState): Show[] {
  const idMap = new Map<string, string>();
  for (const seedComedian of seed.comedians) {
    const existing = matchRoster(legacy, seedComedian);
    if (existing && existing.id !== seedComedian.id) {
      idMap.set(existing.id, seedComedian.id);
    }
  }
  return legacy.shows
    .filter(isDeltaShow)
    .map((show) => {
      const mappedId = idMap.get(show.comedianId);
      return mappedId ? { ...show, comedianId: mappedId } : show;
    });
}

function initialSeed(today: string = todayISO()): StoredState {
  return {
    ...structuredClone(seed),
    lastVisitDate: today,
  };
}

export function load(today: string = todayISO()): StoredState {
  const rawDelta = readKey(DELTA_KEY);
  const rawSaved = readKey(SAVED_SHOWS_KEY);
  const rawVisit = readKey(VISIT_KEY);

  let deltaShows: Show[];
  let savedShowIds: string[] = parseSavedShowIds(rawSaved);
  let visitRecord = parseVisitRecord(rawVisit);
  let legacyPriorIds: Set<string> | null = null;

  if (rawDelta !== null) {
    deltaShows = parseDeltaShows(rawDelta);
  } else {
    deltaShows = [];
    for (const legacyKey of LEGACY_KEYS) {
      const legacy = parseState(readKey(legacyKey));
      if (legacy) {
        deltaShows = extractLegacyDeltaShows(legacy);
        if (rawSaved === null && legacy.savedShowIds.length > 0) {
          savedShowIds = legacy.savedShowIds;
        }
        if (rawVisit === null) {
          legacyPriorIds = new Set<string>([
            ...(legacy.seenShowIds ?? []),
            ...legacy.shows.map((show) => show.id),
          ]);
        }
        break;
      }
    }
    if (deltaShows.length > 0) {
      writeKey(DELTA_KEY, JSON.stringify(deltaShows));
    }
    if (rawSaved === null && savedShowIds.length > 0) {
      writeKey(SAVED_SHOWS_KEY, JSON.stringify(savedShowIds));
    }
    evictLegacyKeys();
  }

  const base = structuredClone(seed);
  const shows = deltaShows.length ? mergeShows(base.shows, deltaShows) : base.shows;

  if (visitRecord) {
    const state: StoredState = {
      comedians: base.comedians,
      shows,
      savedShowIds,
      seenShowIds: visitRecord.seenShowIds,
      lastVisitDate: visitRecord.lastVisitDate,
    };
    const reconciled = reconcileVisit(state, today);
    if (
      reconciled.lastVisitDate !== visitRecord.lastVisitDate ||
      reconciled.seenShowIds !== visitRecord.seenShowIds
    ) {
      writeKey(
        VISIT_KEY,
        JSON.stringify({
          seenShowIds: reconciled.seenShowIds,
          lastVisitDate: reconciled.lastVisitDate,
        }),
      );
    }
    return reconciled;
  }

  if (legacyPriorIds) {
    const newIds = new Set(
      shows
        .filter(
          (show) =>
            isSeedShow(show) &&
            show.date >= today &&
            !legacyPriorIds!.has(show.id),
        )
        .map((show) => show.id),
    );
    const seenShowIds = shows
      .filter((show) => !newIds.has(show.id))
      .map((show) => show.id);
    if (newIds.size > 0) {
      writeKey(VISIT_KEY, JSON.stringify({ seenShowIds, lastVisitDate: today }));
    }
    return {
      comedians: base.comedians,
      shows,
      savedShowIds,
      seenShowIds,
      lastVisitDate: today,
    };
  }

  return {
    comedians: base.comedians,
    shows,
    savedShowIds,
    seenShowIds: shows.map((show) => show.id),
    lastVisitDate: today,
  };
}

export function useTrackerState() {
  const [state, setState] = useState<StoredState>(() =>
    typeof window === "undefined" ? initialSeed() : load(),
  );

  useEffect(() => {
    persistDeltaShows(state.shows);
  }, [state.shows]);

  useEffect(() => {
    persistSavedShowIds(state.savedShowIds);
  }, [state.savedShowIds]);

  useEffect(() => {
    persistVisitRecord(state.seenShowIds, state.lastVisitDate);
  }, [state.seenShowIds, state.lastVisitDate]);

  return [state, setState] as const;
}
