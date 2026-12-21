import { useEffect, useState } from "react";
import type { Comedian, Show, StoredState } from "../types";
import { todayISO } from "./filters";
import { mergeShows } from "./lookupShows";
import { namesMatch } from "./names";
import { safeHttpUrl } from "./safeUrl";
import { SEED_COMEDIANS, SEED_HASH, SEED_SHOWS } from "./seedData";

export const STORAGE_KEY = "comedian-tracker:state";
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

function isSeedShow(show: Show) {
  return show.source !== "user" && show.source !== "lookup";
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
      return show.source === "user" || show.source === "lookup";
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
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (!Array.isArray(parsed.comedians) || !Array.isArray(parsed.shows)) {
      return null;
    }
    const next: StoredState = {
      comedians: parsed.comedians.map((comedian) => ({
        ...comedian,
        tourUrl: safeHttpUrl(comedian?.tourUrl),
      })),
      shows: parsed.shows.map((show) => ({
        ...show,
        ticketUrl: safeHttpUrl(show?.ticketUrl),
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
    if (typeof parsed.seedHash === "string" && parsed.seedHash.length > 0) {
      next.seedHash = parsed.seedHash;
    }
    return next;
  } catch {
    return null;
  }
}

const SNAPSHOT_KEY_PATTERN = /^comedian-tracker:v\d+$/;

// Storage can throw (private windows, blocked site data); the tracker still
// works from the seed in that case, it just won't remember changes.
function readKey(key: string) {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function removeKey(key: string) {
  try {
    localStorage.removeItem(key);
  } catch {
    /* ignore */
  }
}

export function pruneLegacyKeys(activeKey = STORAGE_KEY) {
  const keysToRemove = new Set<string>(
    LEGACY_KEYS.filter((legacyKey) => legacyKey !== activeKey),
  );
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const candidate = localStorage.key(i);
      if (
        candidate &&
        candidate !== activeKey &&
        SNAPSHOT_KEY_PATTERN.test(candidate)
      ) {
        keysToRemove.add(candidate);
      }
    }
  } catch {
    /* ignore */
  }
  for (const key of keysToRemove) {
    removeKey(key);
  }
}

export function writeKey(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
    pruneLegacyKeys(key);
    return;
  } catch {
    /* retry once after pruning superseded snapshots */
  }
  pruneLegacyKeys(key);
  try {
    localStorage.setItem(key, value);
  } catch {
    /* ignore */
  }
}

function serializeState(state: StoredState, seedHash: string) {
  return JSON.stringify({
    ...state,
    seedHash,
  });
}

function initialSeed(today: string = todayISO()): StoredState {
  return {
    ...structuredClone(seed),
    lastVisitDate: today,
  };
}

export function load(
  expectedSeedHash: string = SEED_HASH,
  today: string = todayISO(),
): StoredState {
  const current = parseState(readKey(STORAGE_KEY));
  if (current) {
    if (current.seedHash === expectedSeedHash) {
      return reconcileVisit(current, today);
    }
    const hydrated = hydrateSeedShows(current, today);
    writeKey(STORAGE_KEY, serializeState(hydrated, expectedSeedHash));
    return hydrated;
  }
  for (const legacyKey of LEGACY_KEYS) {
    const legacy = parseState(readKey(legacyKey));
    if (legacy) {
      const hydrated = hydrateSeedShows(legacy, today);
      writeKey(STORAGE_KEY, serializeState(hydrated, expectedSeedHash));
      return hydrated;
    }
  }
  return initialSeed(today);
}

export function useTrackerState() {
  const [state, setState] = useState<StoredState>(() =>
    typeof window === "undefined" ? initialSeed() : load(),
  );

  useEffect(() => {
    writeKey(STORAGE_KEY, serializeState(state, SEED_HASH));
  }, [state]);

  return [state, setState] as const;
}

export function resetSeed(): StoredState {
  const next = initialSeed();
  writeKey(STORAGE_KEY, serializeState(next, SEED_HASH));
  return next;
}
