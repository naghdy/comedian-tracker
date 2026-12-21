import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it } from "node:test";
import { coordsForShow, placeForShow } from "./geo";
import {
  computeSeedHash,
  SEED_COMEDIANS,
  SEED_HASH,
  SEED_SHOWS,
} from "./seedData";
import {
  advanceSeenShows,
  hydrateJeffSeed,
  hydrateSeedShows,
  LEGACY_KEYS,
  load,
  newSeedShowIds,
  parseState,
  pruneLegacyKeys,
  reconcileVisit,
  resetSeed,
  STORAGE_KEY,
  writeKey,
} from "./storage";
import type { Show, StoredState } from "../types";

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_24H_RE = /^\d{2}:\d{2}$/;
const THEME_KEY = "comedian-tracker:theme";

function createMemoryStorage(initial: Record<string, string> = {}): Storage {
  const store = new Map<string, string>(Object.entries(initial));
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
}

function createThrowingStorage(): Storage {
  const fail = () => {
    throw new Error("Storage disabled");
  };
  return {
    get length() {
      return 0;
    },
    clear: fail,
    getItem: fail,
    key: fail,
    removeItem: fail,
    setItem: fail,
  };
}

describe("seed data invariants", () => {
  it("has valid unique comedians in SEED_COMEDIANS", () => {
    assert.ok(SEED_COMEDIANS.length > 0);
    const seen = new Set<string>();
    for (const comedian of SEED_COMEDIANS) {
      assert.ok(comedian.id.trim().length > 0, "comedian.id must be non-empty");
      assert.ok(comedian.name.trim().length > 0, `${comedian.id} missing name`);
      assert.ok(comedian.color.trim().length > 0, `${comedian.id} missing color`);
      assert.equal(seen.has(comedian.id), false, `duplicate comedian id: ${comedian.id}`);
      seen.add(comedian.id);
    }
  });

  it("has valid schema, unique IDs, valid comedianId, and listed source for every seed show", () => {
    assert.ok(SEED_SHOWS.length > 0);
    const comedianIds = new Set(SEED_COMEDIANS.map((c) => c.id));
    const seenShowIds = new Set<string>();
    const seenComedianDates = new Set<string>();

    for (const show of SEED_SHOWS) {
      assert.ok(show.id.trim().length > 0, "show.id must be non-empty");
      assert.equal(seenShowIds.has(show.id), false, `duplicate show id: ${show.id}`);
      seenShowIds.add(show.id);

      assert.equal(
        comedianIds.has(show.comedianId),
        true,
        `${show.id} references unknown comedianId: ${show.comedianId}`,
      );
      assert.ok(show.title.trim().length > 0, `${show.id} missing title`);
      assert.ok(show.venue.trim().length > 0, `${show.id} missing venue`);
      assert.ok(show.city.trim().length > 0, `${show.id} missing city`);
      assert.match(show.date, ISO_DATE_RE, `${show.id} invalid date: ${show.date}`);
      if (show.time !== undefined) {
        assert.match(show.time, TIME_24H_RE, `${show.id} invalid time: ${show.time}`);
      }
      assert.equal(show.source, "listed", `${show.id} must have source === "listed"`);
      assert.notEqual(show.sample, true, `${show.id} must not be a sample placeholder`);

      const nightKey = `${show.comedianId}|${show.date}`;
      assert.equal(
        seenComedianDates.has(nightKey),
        false,
        `multiple seed rows for same comedian/date: ${nightKey} (${show.id})`,
      );
      seenComedianDates.add(nightKey);
    }
  });

  it("resolves a map pin via coordsForShow for every seed show", () => {
    for (const show of SEED_SHOWS) {
      const coords = coordsForShow(show);
      assert.ok(coords, `missing city pin for ${show.id} (${show.city}, ${show.region ?? ""})`);
      assert.equal(Number.isFinite(coords.lat), true, `non-finite lat for ${show.id}`);
      assert.equal(Number.isFinite(coords.lng), true, `non-finite lng for ${show.id}`);

      const place = placeForShow(show);
      if (place?.city === "Los Angeles") {
        assert.match(
          show.city,
          /^(los angeles|hollywood|west hollywood|beverly hills|brea|la)$/i,
          `${show.id} (${show.city}, ${show.region ?? ""}) unexpectedly pinned to Los Angeles`,
        );
      }
    }
  });
});

describe("SEED_HASH and computeSeedHash", () => {
  it("computes a deterministic 16-char lowercase hex hash", () => {
    assert.match(SEED_HASH, /^[0-9a-f]{16}$/);
    assert.equal(computeSeedHash(SEED_COMEDIANS, SEED_SHOWS), SEED_HASH);
    assert.equal(computeSeedHash(SEED_COMEDIANS, SEED_SHOWS), SEED_HASH);
  });

  it("changes when any show is added, removed, or edited", () => {
    const extraShow: Show = {
      id: "test-2027-07-01-austin",
      comedianId: SEED_COMEDIANS[0].id,
      title: "Test Show",
      venue: "Test Club",
      city: "Austin",
      region: "TX",
      country: "US",
      date: "2027-07-01",
      source: "listed",
    };
    const withAdded = computeSeedHash(SEED_COMEDIANS, [...SEED_SHOWS, extraShow]);
    assert.notEqual(withAdded, SEED_HASH);

    const withRemoved = computeSeedHash(SEED_COMEDIANS, SEED_SHOWS.slice(1));
    assert.notEqual(withRemoved, SEED_HASH);

    const editedShows = SEED_SHOWS.map((show, index) =>
      index === 0 ? { ...show, venue: `${show.venue} (Updated)` } : show,
    );
    const withEdited = computeSeedHash(SEED_COMEDIANS, editedShows);
    assert.notEqual(withEdited, SEED_HASH);
  });

  it("changes when any comedian metadata is edited", () => {
    const editedComedians = SEED_COMEDIANS.map((comedian, index) =>
      index === 0 ? { ...comedian, tourUrl: "https://example.com/updated-tour" } : comedian,
    );
    assert.notEqual(computeSeedHash(editedComedians, SEED_SHOWS), SEED_HASH);
  });
});

describe("hydrateSeedShows", () => {
  it("exports hydrateJeffSeed as a compatible alias", () => {
    assert.equal(hydrateJeffSeed, hydrateSeedShows);
  });

  it("hydrates an empty state with all seed comedians and seed shows", () => {
    const next = hydrateSeedShows({ comedians: [], shows: [] });
    assert.equal(next.comedians.length, SEED_COMEDIANS.length);
    assert.equal(next.shows.length, SEED_SHOWS.length);
    for (const comedian of SEED_COMEDIANS) {
      assert.ok(next.comedians.some((c) => c.id === comedian.id));
    }
  });

  it("replaces stale listed rows, keeps user and lookup rows, and refreshes stale tourUrl", () => {
    const target = SEED_COMEDIANS.find((c) => c.id === "jeff-arcuri") ?? SEED_COMEDIANS[0];
    const targetSeedShows = SEED_SHOWS.filter((s) => s.comedianId === target.id);
    assert.ok(targetSeedShows.length > 0);

    const userShow: Show = {
      id: "user-custom-night",
      comedianId: target.id,
      title: `${target.name} Secret Set`,
      venue: "Local Basement",
      city: "Austin",
      date: "2027-08-15",
      source: "user",
    };
    const lookupShow: Show = {
      id: "lookup-custom-night",
      comedianId: target.id,
      title: `${target.name} Festival`,
      venue: "Civic Hall",
      city: "Seattle",
      date: "2027-09-20",
      source: "lookup",
    };
    const staleListedShow: Show = {
      id: "stale-listed-row",
      comedianId: target.id,
      title: target.name,
      venue: "Old Club",
      city: "Nowhere",
      date: "2026-01-01",
      source: "listed",
    };

    const incoming: StoredState = {
      comedians: [
        {
          id: target.id,
          name: target.name,
          color: target.color,
          tourUrl: "https://www.ticketmaster.com/jeff-arcuri-tickets/artist/2569710",
        },
      ],
      shows: [staleListedShow, userShow, lookupShow],
      savedShowIds: [],
    };

    const next = hydrateSeedShows(incoming);
    assert.equal(
      next.shows.some((s) => s.id === "stale-listed-row"),
      false,
      "stale listed row should be replaced",
    );
    assert.equal(
      next.shows.some((s) => s.id === userShow.id),
      true,
      "user show must be preserved",
    );
    assert.equal(
      next.shows.some((s) => s.id === lookupShow.id),
      true,
      "lookup show must be preserved",
    );
    for (const seedShow of targetSeedShows) {
      assert.equal(
        next.shows.some((s) => s.id === seedShow.id),
        true,
        `missing hydrated seed show ${seedShow.id}`,
      );
    }
    const updatedComedian = next.comedians.find((c) => c.id === target.id);
    assert.equal(updatedComedian?.tourUrl, target.tourUrl);
  });

  it("remaps comedianId when an existing roster entry matches by name with a custom id", () => {
    const seedComedian = SEED_COMEDIANS.find((c) =>
      SEED_SHOWS.some((s) => s.comedianId === c.id),
    )!;
    const expectedSeedCount = SEED_SHOWS.filter(
      (s) => s.comedianId === seedComedian.id,
    ).length;

    const incoming: StoredState = {
      comedians: [
        {
          id: "custom-id",
          name: seedComedian.name,
          color: "#123456",
        },
      ],
      shows: [
        {
          id: "custom-user-show",
          comedianId: "custom-id",
          title: seedComedian.name,
          venue: "My Club",
          city: "Denver",
          date: "2027-10-10",
          source: "user",
        },
      ],
      savedShowIds: [],
    };

    const next = hydrateSeedShows(incoming);
    const customShows = next.shows.filter((s) => s.comedianId === "custom-id");
    assert.equal(customShows.length, expectedSeedCount + 1);
    assert.equal(
      customShows.some((s) => s.id === "custom-user-show"),
      true,
    );
  });
});

describe("load() and resetSeed()", () => {
  const originalLocalStorage = Object.getOwnPropertyDescriptor(
    globalThis,
    "localStorage",
  );

  function setLocalStorage(storage: Storage) {
    Object.defineProperty(globalThis, "localStorage", {
      value: storage,
      configurable: true,
      writable: true,
    });
  }

  beforeEach(() => {
    setLocalStorage(createMemoryStorage());
  });

  afterEach(() => {
    if (originalLocalStorage) {
      Object.defineProperty(globalThis, "localStorage", originalLocalStorage);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it("covers comedian-tracker:v26 down to comedian-tracker:v4 in LEGACY_KEYS", () => {
    assert.equal(STORAGE_KEY, "comedian-tracker:state");
    assert.equal(LEGACY_KEYS[0], "comedian-tracker:v26");
    assert.equal(LEGACY_KEYS[LEGACY_KEYS.length - 1], "comedian-tracker:v4");
    assert.equal(LEGACY_KEYS.length, 23);
    for (let version = 26; version >= 4; version -= 1) {
      assert.equal(
        LEGACY_KEYS.includes(`comedian-tracker:v${version}` as (typeof LEGACY_KEYS)[number]),
        true,
      );
    }
  });

  it("returns the bundled seed on a fresh browser", () => {
    const loaded = load();
    assert.equal(loaded.comedians.length, SEED_COMEDIANS.length);
    assert.equal(loaded.shows.length, SEED_SHOWS.length);
  });

  it("returns stored state as-is when seedHash matches, preserving local edits", () => {
    const userShow: Show = {
      id: "user-local-edit",
      comedianId: SEED_COMEDIANS[0].id,
      title: "Personal Show",
      venue: "Small Room",
      city: "Boston",
      date: "2027-05-05",
      source: "user",
    };
    // Simulate a visitor removing the first listed seed show and adding a personal show
    const editedShows = [...SEED_SHOWS.slice(1), userShow];
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        comedians: SEED_COMEDIANS,
        shows: editedShows,
        seedHash: SEED_HASH,
      }),
    );

    const loaded = load(SEED_HASH);
    assert.equal(loaded.shows.length, editedShows.length);
    assert.equal(
      loaded.shows.some((s) => s.id === SEED_SHOWS[0].id),
      false,
      "removed listed show should stay removed when seedHash matches",
    );
    assert.equal(
      loaded.shows.some((s) => s.id === userShow.id),
      true,
      "user show should stay intact",
    );
  });

  it("re-hydrates and persists new seedHash when stored seedHash differs or is missing", () => {
    const userShow: Show = {
      id: "user-keep-me",
      comedianId: SEED_COMEDIANS[0].id,
      title: "Personal Night",
      venue: "Comedy Cellar",
      city: "New York",
      date: "2027-11-11",
      source: "user",
    };
    const lookupShow: Show = {
      id: "lookup-keep-me",
      comedianId: SEED_COMEDIANS[0].id,
      title: "Lookup Night",
      venue: "Arena",
      city: "Chicago",
      date: "2027-11-12",
      source: "lookup",
    };
    const staleListed: Show = {
      id: "stale-listed-from-old-hash",
      comedianId: SEED_COMEDIANS[0].id,
      title: "Old Tour",
      venue: "Old Venue",
      city: "Old City",
      date: "2026-02-02",
      source: "listed",
    };

    for (const storedHash of ["0000000000000000", undefined]) {
      setLocalStorage(
        createMemoryStorage({
          [THEME_KEY]: "light",
          [STORAGE_KEY]: JSON.stringify({
            comedians: [SEED_COMEDIANS[0]],
            shows: [staleListed, userShow, lookupShow],
            ...(storedHash ? { seedHash: storedHash } : {}),
          }),
        }),
      );

      const loaded = load(SEED_HASH);
      assert.equal(loaded.comedians.length, SEED_COMEDIANS.length);
      assert.equal(
        loaded.shows.some((s) => s.id === staleListed.id),
        false,
        "stale listed show should be replaced on hash mismatch",
      );
      assert.equal(loaded.shows.some((s) => s.id === userShow.id), true);
      assert.equal(loaded.shows.some((s) => s.id === lookupShow.id), true);
      for (const seedShow of SEED_SHOWS) {
        assert.equal(loaded.shows.some((s) => s.id === seedShow.id), true);
      }

      const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as StoredState;
      assert.equal(persisted.seedHash, SEED_HASH);
      assert.equal(localStorage.getItem(THEME_KEY), "light");
    }
  });

  it("handles corrupt JSON under the stable key without throwing", () => {
    setLocalStorage(
      createMemoryStorage({
        [STORAGE_KEY]: "{not valid json",
      }),
    );

    const loaded = load();
    assert.equal(loaded.comedians.length, SEED_COMEDIANS.length);
    assert.equal(loaded.shows.length, SEED_SHOWS.length);
  });

  it("migrates legacy snapshots from v26, v25, v24, v23, v22, and v4 to the stable key preserving user and lookup rows", () => {
    for (const legacyKey of [
      "comedian-tracker:v26",
      "comedian-tracker:v25",
      "comedian-tracker:v24",
      "comedian-tracker:v23",
      "comedian-tracker:v22",
      "comedian-tracker:v4",
    ]) {
      const userShow: Show = {
        id: `user-${legacyKey}`,
        comedianId: SEED_COMEDIANS[0].id,
        title: "Saved User Night",
        venue: "Corner Club",
        city: "Austin",
        date: "2027-07-07",
        source: "user",
      };
      const lookupShow: Show = {
        id: `lookup-${legacyKey}`,
        comedianId: SEED_COMEDIANS[0].id,
        title: "Saved Lookup Night",
        venue: "Main Theater",
        city: "Denver",
        date: "2027-07-08",
        source: "lookup",
      };
      const staleListed: Show = {
        id: `stale-${legacyKey}`,
        comedianId: SEED_COMEDIANS[0].id,
        title: "Old Listed Night",
        venue: "Old Venue",
        city: "Nowhere",
        date: "2026-03-03",
        source: "listed",
      };

      setLocalStorage(
        createMemoryStorage({
          [THEME_KEY]: "light",
          [legacyKey]: JSON.stringify({
            comedians: [SEED_COMEDIANS[0]],
            shows: [staleListed, userShow, lookupShow],
          }),
        }),
      );

      const loaded = load();
      assert.equal(loaded.comedians.length, SEED_COMEDIANS.length, legacyKey);
      assert.equal(loaded.shows.some((s) => s.id === staleListed.id), false, legacyKey);
      assert.equal(loaded.shows.some((s) => s.id === userShow.id), true, legacyKey);
      assert.equal(loaded.shows.some((s) => s.id === lookupShow.id), true, legacyKey);
      assert.equal(
        loaded.shows.filter((s) => s.source === "listed").length,
        SEED_SHOWS.length,
        legacyKey,
      );

      const persistedRaw = localStorage.getItem(STORAGE_KEY);
      assert.ok(persistedRaw, `${legacyKey} should persist migrated state to ${STORAGE_KEY}`);
      const persisted = JSON.parse(persistedRaw) as StoredState;
      assert.equal(persisted.seedHash, SEED_HASH);
      assert.equal(persisted.shows.some((s) => s.id === userShow.id), true);
      assert.equal(persisted.shows.some((s) => s.id === lookupShow.id), true);
      assert.equal(localStorage.getItem(THEME_KEY), "light");
    }
  });

  it("picks the newest valid legacy snapshot and skips corrupt ones", () => {
    const v22UserShow: Show = {
      id: "user-from-v22",
      comedianId: SEED_COMEDIANS[0].id,
      title: "From v22",
      venue: "Club 22",
      city: "Seattle",
      date: "2027-08-01",
      source: "user",
    };
    const v4UserShow: Show = {
      id: "user-from-v4",
      comedianId: SEED_COMEDIANS[0].id,
      title: "From v4",
      venue: "Club 4",
      city: "Miami",
      date: "2027-08-02",
      source: "user",
    };

    setLocalStorage(
      createMemoryStorage({
        [STORAGE_KEY]: "corrupt-json",
        "comedian-tracker:v23": "{also-corrupt",
        "comedian-tracker:v22": JSON.stringify({
          comedians: [SEED_COMEDIANS[0]],
          shows: [v22UserShow],
        }),
        "comedian-tracker:v4": JSON.stringify({
          comedians: [SEED_COMEDIANS[0]],
          shows: [v4UserShow],
        }),
      }),
    );

    const loaded = load();
    assert.equal(loaded.shows.some((s) => s.id === v22UserShow.id), true);
    assert.equal(loaded.shows.some((s) => s.id === v4UserShow.id), false);
  });

  it("works cleanly when localStorage throws (private browsing) and leaves theme key untouched", () => {
    setLocalStorage(createThrowingStorage());
    const loaded = load();
    assert.equal(loaded.comedians.length, SEED_COMEDIANS.length);
    assert.equal(loaded.shows.length, SEED_SHOWS.length);

    const reset = resetSeed();
    assert.equal(reset.comedians.length, SEED_COMEDIANS.length);
    assert.equal(reset.shows.length, SEED_SHOWS.length);
  });

  it("resetSeed writes bundled seed with current seedHash without touching theme", () => {
    setLocalStorage(
      createMemoryStorage({
        [THEME_KEY]: "light",
      }),
    );

    const reset = resetSeed();
    assert.equal(reset.comedians.length, SEED_COMEDIANS.length);
    assert.equal(reset.shows.length, SEED_SHOWS.length);

    const persisted = JSON.parse(localStorage.getItem(STORAGE_KEY)!) as StoredState;
    assert.equal(persisted.seedHash, SEED_HASH);
    assert.equal(persisted.shows.length, SEED_SHOWS.length);
    assert.equal(localStorage.getItem(THEME_KEY), "light");
  });
});

describe("visit tracking and seed diffing", () => {
  const DEC_7_ADDED = [
    "rg-2027-05-11-manchester",
    "rg-2027-10-21-london",
    "rg-2027-10-22-london",
    "rg-2027-10-23-london",
    "ma-2027-03-25-raleigh",
    "ma-2027-03-26-raleigh",
    "ma-2027-03-27-raleigh",
    "sa-2027-04-02-boston",
    "sa-2027-04-03-washington",
    "sa-2027-05-21-grand-prairie",
    "sa-2027-05-22-sugar-land",
    "sa-2027-06-04-atlanta",
    "sa-2027-06-05-denver",
    "sa-2027-06-18-bend",
    "sa-2027-06-19-seattle",
  ];

  it("diffs newly added upcoming seed shows when migrating from a legacy snapshot", () => {
    const addedSet = new Set(DEC_7_ADDED);
    const legacy: StoredState = {
      comedians: SEED_COMEDIANS,
      shows: SEED_SHOWS.filter((show) => !addedSet.has(show.id)),
      savedShowIds: [],
    };

    const hydrated = hydrateSeedShows(legacy, "2026-12-10");
    const detected = newSeedShowIds(hydrated, "2026-12-10");

    assert.equal(detected.length, 15);
    assert.deepEqual([...detected].sort(), [...DEC_7_ADDED].sort());
    assert.equal(hydrated.lastVisitDate, "2026-12-10");
  });

  it("excludes past shows and user-added shows from newSeedShowIds", () => {
    const legacy: StoredState = {
      comedians: SEED_COMEDIANS,
      shows: [
        ...SEED_SHOWS.filter((show) => show.id !== "rg-2026-09-09-cambridge"),
        {
          id: "user-custom-night",
          comedianId: "jeff-arcuri",
          title: "Jeff Arcuri",
          venue: "Local Club",
          city: "Austin",
          date: "2027-08-01",
          source: "user",
        },
      ],
      savedShowIds: [],
    };

    const hydrated = hydrateSeedShows(legacy, "2026-12-10");
    assert.deepEqual(newSeedShowIds(hydrated, "2026-12-10"), []);
  });

  it("preserves unseen shows on same-day reload and advances seenShowIds on a later day", () => {
    const addedSet = new Set(DEC_7_ADDED);
    const legacy: StoredState = {
      comedians: SEED_COMEDIANS,
      shows: SEED_SHOWS.filter((show) => !addedSet.has(show.id)),
      savedShowIds: [],
    };

    const hydrated = hydrateSeedShows(legacy, "2026-12-10");
    const sameDay = reconcileVisit(hydrated, "2026-12-10");
    assert.equal(newSeedShowIds(sameDay, "2026-12-10").length, 15);

    const nextDay = reconcileVisit(hydrated, "2026-12-11");
    assert.deepEqual(newSeedShowIds(nextDay, "2026-12-11"), []);
    assert.equal(nextDay.lastVisitDate, "2026-12-11");
  });

  it("clears new shows immediately when advanceSeenShows is called", () => {
    const addedSet = new Set(DEC_7_ADDED);
    const legacy: StoredState = {
      comedians: SEED_COMEDIANS,
      shows: SEED_SHOWS.filter((show) => !addedSet.has(show.id)),
      savedShowIds: [],
    };

    const hydrated = hydrateSeedShows(legacy, "2026-12-10");
    assert.equal(newSeedShowIds(hydrated, "2026-12-10").length, 15);

    const marked = advanceSeenShows(hydrated, "2026-12-10");
    assert.deepEqual(newSeedShowIds(marked, "2026-12-10"), []);
    assert.equal(marked.seenShowIds?.length, marked.shows.length);
  });
});

describe("savedShowIds persistence", () => {
  it("preserves savedShowIds across hydrateSeedShows without pruning", () => {
    const incoming: StoredState = {
      comedians: [
        {
          id: "jeff-arcuri",
          name: "Jeff Arcuri",
          color: "#fff",
        },
      ],
      shows: [
        {
          id: "user-austin",
          comedianId: "jeff-arcuri",
          title: "Jeff Arcuri",
          venue: "Local Club",
          city: "Austin",
          date: "2026-12-01",
          source: "user",
        },
      ],
      savedShowIds: ["ja-2026-12-17-denver", "user-austin", "ja-2026-12-17-denver", "past-show-id"],
    };
    const next = hydrateSeedShows(incoming);
    assert.deepEqual(next.savedShowIds, [
      "ja-2026-12-17-denver",
      "user-austin",
      "past-show-id",
    ]);
  });

  it("defaults missing savedShowIds to an empty array when migrating legacy storage", () => {
    const legacyJson = JSON.stringify({ comedians: [], shows: [] });
    const parsed = parseState(legacyJson);
    assert.ok(parsed);
    assert.deepEqual(parsed.savedShowIds, []);

    const hydrated = hydrateSeedShows({ comedians: [], shows: [] });
    assert.deepEqual(hydrated.savedShowIds, []);
  });

  it("sanitizes savedShowIds in parseState", () => {
    const raw = JSON.stringify({
      comedians: [],
      shows: [],
      savedShowIds: ["a", "b", "a", 123, "", null],
    });
    const parsed = parseState(raw);
    assert.ok(parsed);
    assert.deepEqual(parsed.savedShowIds, ["a", "b"]);
  });
});

describe("parseState URL allowlist", () => {
  it("strips non-HTTP tourUrl and ticketUrl while keeping valid http and https links", () => {
    const raw = JSON.stringify({
      comedians: [
        { id: "bad-js", name: "Bad JS", color: "#fff", tourUrl: "javascript:/*inert-marker*/void(0)" },
        { id: "bad-data", name: "Bad Data", color: "#fff", tourUrl: "data:text/plain,inert-marker" },
        { id: "bad-mixed", name: "Bad Mixed", color: "#fff", tourUrl: "  JaVaScRiPt:void(0)" },
        { id: "good-http", name: "Good HTTP", color: "#fff", tourUrl: "http://example.com/tour" },
        { id: "good-https", name: "Good HTTPS", color: "#fff", tourUrl: "https://example.com/tour" },
      ],
      shows: [
        {
          id: "s-bad-js",
          comedianId: "bad-js",
          title: "Test",
          venue: "Club",
          city: "Seattle",
          date: "2026-12-15",
          ticketUrl: "javascript:/*inert-marker*/void(0)",
          source: "user",
        },
        {
          id: "s-bad-vbs",
          comedianId: "bad-data",
          title: "Test",
          venue: "Club",
          city: "Seattle",
          date: "2026-12-16",
          ticketUrl: "vbscript:msgbox(1)",
          source: "user",
        },
        {
          id: "s-good-http",
          comedianId: "good-http",
          title: "Test",
          venue: "Club",
          city: "Seattle",
          date: "2026-12-17",
          ticketUrl: "http://tickets.example.com/1",
          source: "user",
        },
        {
          id: "s-good-https",
          comedianId: "good-https",
          title: "Test",
          venue: "Club",
          city: "Seattle",
          date: "2026-12-18",
          ticketUrl: "https://tickets.example.com/2",
          source: "user",
        },
      ],
    });
    const parsed = parseState(raw);
    assert.ok(parsed);
    assert.equal(parsed.comedians.find((c) => c.id === "bad-js")?.tourUrl, undefined);
    assert.equal(parsed.comedians.find((c) => c.id === "bad-data")?.tourUrl, undefined);
    assert.equal(parsed.comedians.find((c) => c.id === "bad-mixed")?.tourUrl, undefined);
    assert.equal(parsed.comedians.find((c) => c.id === "good-http")?.tourUrl, "http://example.com/tour");
    assert.equal(parsed.comedians.find((c) => c.id === "good-https")?.tourUrl, "https://example.com/tour");

    assert.equal(parsed.shows.find((s) => s.id === "s-bad-js")?.ticketUrl, undefined);
    assert.equal(parsed.shows.find((s) => s.id === "s-bad-vbs")?.ticketUrl, undefined);
    assert.equal(parsed.shows.find((s) => s.id === "s-good-http")?.ticketUrl, "http://tickets.example.com/1");
    assert.equal(parsed.shows.find((s) => s.id === "s-good-https")?.ticketUrl, "https://tickets.example.com/2");
  });
});

function createMockStorage(initial: Record<string, string> = {}, maxBytes?: number) {
  const entries = new Map<string, string>(Object.entries(initial));
  const usedBytes = () => {
    let total = 0;
    for (const [k, v] of entries) {
      total += (k.length + v.length) * 2;
    }
    return total;
  };
  let setAttempts = 0;

  const storage: Storage & { getSetAttempts: () => number; keys: () => string[] } = {
    get length() {
      return entries.size;
    },
    clear() {
      entries.clear();
    },
    getItem(key: string) {
      return entries.has(key) ? (entries.get(key) ?? null) : null;
    },
    key(index: number) {
      return Array.from(entries.keys())[index] ?? null;
    },
    removeItem(key: string) {
      entries.delete(key);
    },
    setItem(key: string, value: string) {
      setAttempts += 1;
      if (maxBytes !== undefined) {
        const previous = entries.has(key) ? (key.length + (entries.get(key)?.length ?? 0)) * 2 : 0;
        const nextBytes = usedBytes() - previous + (key.length + value.length) * 2;
        if (nextBytes > maxBytes) {
          const err = new Error("QuotaExceededError");
          err.name = "QuotaExceededError";
          throw err;
        }
      }
      entries.set(key, String(value));
    },
    getSetAttempts: () => setAttempts,
    keys: () => Array.from(entries.keys()).sort(),
  };

  return storage;
}

describe("localStorage legacy key pruning", () => {
  const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "localStorage");

  const installStorage = (mock: Storage) => {
    Object.defineProperty(globalThis, "localStorage", {
      value: mock,
      configurable: true,
      writable: true,
    });
  };

  afterEach(() => {
    if (originalDescriptor) {
      Object.defineProperty(globalThis, "localStorage", originalDescriptor);
    } else {
      delete (globalThis as { localStorage?: Storage }).localStorage;
    }
  });

  it("removes LEGACY_KEYS and older versioned snapshot keys while keeping active key, theme, and unrelated keys", () => {
    const mock = createMockStorage({
      [STORAGE_KEY]: '{"comedians":[],"shows":[]}',
      "comedian-tracker:v23": '{"comedians":[],"shows":[]}',
      "comedian-tracker:v22": '{"comedians":[],"shows":[]}',
      "comedian-tracker:v10": '{"comedians":[],"shows":[]}',
      "comedian-tracker:v4": '{"comedians":[],"shows":[]}',
      "comedian-tracker:v3": '{"comedians":[],"shows":[]}',
      "comedian-tracker:v1": '{"comedians":[],"shows":[]}',
      "comedian-tracker:theme": "light",
      "comedian-tracker:v23-backup": "keep-me",
      "other-app:v1": "unrelated",
    });
    installStorage(mock);

    pruneLegacyKeys(STORAGE_KEY);

    assert.deepEqual(mock.keys(), [
      STORAGE_KEY,
      "comedian-tracker:theme",
      "comedian-tracker:v23-backup",
      "other-app:v1",
    ]);
    assert.equal(mock.getItem("comedian-tracker:theme"), "light");
    assert.equal(mock.getItem("other-app:v1"), "unrelated");
  });

  it("prunes legacy keys on a normal writeKey call", () => {
    const mock = createMockStorage({
      "comedian-tracker:v23": "old-v23",
      "comedian-tracker:v22": "old-v22",
      "comedian-tracker:v19": "old-v19",
      "comedian-tracker:v2": "old-v2",
      "comedian-tracker:theme": "dark",
    });
    installStorage(mock);

    writeKey(STORAGE_KEY, '{"comedians":[],"shows":[]}');

    assert.deepEqual(mock.keys(), [
      STORAGE_KEY,
      "comedian-tracker:theme",
    ]);
    assert.equal(mock.getItem(STORAGE_KEY), '{"comedians":[],"shows":[]}');
    assert.equal(mock.getItem("comedian-tracker:theme"), "dark");
    assert.equal(mock.getSetAttempts(), 1);
  });

  it("recovers from QuotaExceededError by pruning legacy keys and retrying once", () => {
    const legacyPayload = "x".repeat(600);
    const activePayload = JSON.stringify({ comedians: [], shows: [] });
    // Enough quota for activePayload + theme, but not when legacy snapshots are still present.
    const maxBytes = (STORAGE_KEY.length + activePayload.length + 100) * 2;
    const mock = createMockStorage(
      {
        "comedian-tracker:v23": legacyPayload,
        "comedian-tracker:v22": legacyPayload,
        "comedian-tracker:v21": legacyPayload,
        "comedian-tracker:v2": legacyPayload,
        "comedian-tracker:theme": "light",
      },
      maxBytes,
    );
    installStorage(mock);

    writeKey(STORAGE_KEY, activePayload);

    assert.equal(mock.getSetAttempts(), 2);
    assert.equal(mock.getItem(STORAGE_KEY), activePayload);
    assert.equal(mock.getItem("comedian-tracker:theme"), "light");
    assert.deepEqual(mock.keys(), [
      STORAGE_KEY,
      "comedian-tracker:theme",
    ]);
  });

  it("preserves user and lookup shows when migrating from a legacy key and pruning old snapshots", () => {
    const legacySnapshot: StoredState = {
      comedians: [
        {
          id: "jeff-arcuri",
          name: "Jeff Arcuri",
          color: "#fff",
        },
      ],
      shows: [
        {
          id: "user-saved-show",
          comedianId: "jeff-arcuri",
          title: "Jeff Arcuri",
          venue: "Local Club",
          city: "Austin",
          date: "2027-02-14",
          source: "user",
        },
        {
          id: "lookup-saved-show",
          comedianId: "jeff-arcuri",
          title: "Jeff Arcuri Live",
          venue: "Lookup Theatre",
          city: "Chicago",
          date: "2027-03-10",
          source: "lookup",
        },
      ],
      savedShowIds: [],
    };
    const mock = createMockStorage({
      "comedian-tracker:v22": JSON.stringify(legacySnapshot),
      "comedian-tracker:v18": JSON.stringify({ comedians: [], shows: [] }),
      "comedian-tracker:v3": JSON.stringify({ comedians: [], shows: [] }),
      "comedian-tracker:theme": "light",
    });
    installStorage(mock);

    const migrated = load();
    assert.equal(
      migrated.shows.some((show) => show.id === "user-saved-show" && show.source === "user"),
      true,
    );
    assert.equal(
      migrated.shows.some((show) => show.id === "lookup-saved-show" && show.source === "lookup"),
      true,
    );

    assert.deepEqual(mock.keys(), [
      STORAGE_KEY,
      "comedian-tracker:theme",
    ]);
    const persisted = JSON.parse(mock.getItem(STORAGE_KEY) ?? "{}") as StoredState;
    assert.equal(persisted.seedHash, SEED_HASH);
    assert.equal(
      persisted.shows.some((show) => show.id === "user-saved-show" && show.source === "user"),
      true,
    );
    assert.equal(
      persisted.shows.some((show) => show.id === "lookup-saved-show" && show.source === "lookup"),
      true,
    );
    assert.equal(mock.getItem("comedian-tracker:theme"), "light");
  });

  it("prunes leftover legacy keys during resetSeed while keeping theme", () => {
    const mock = createMockStorage({
      "comedian-tracker:v26": "old-v26",
      "comedian-tracker:v25": "old-v25",
      "comedian-tracker:v24": "old-v24",
      "comedian-tracker:v23": "old-v23",
      "comedian-tracker:v22": "old-v22",
      "comedian-tracker:v4": "old-v4",
      "comedian-tracker:v1": "old-v1",
      "comedian-tracker:theme": "light",
    });
    installStorage(mock);

    const next = resetSeed();

    assert.equal(next.shows.length, SEED_SHOWS.length);
    assert.deepEqual(mock.keys(), [
      STORAGE_KEY,
      "comedian-tracker:theme",
    ]);
    assert.equal(mock.getItem("comedian-tracker:theme"), "light");
  });

  it("falls back silently when storage throws in private or blocked mode", () => {
    const blockedStorage: Storage = {
      get length(): number {
        throw new Error("SecurityError");
      },
      clear() {
        throw new Error("SecurityError");
      },
      getItem() {
        throw new Error("SecurityError");
      },
      key() {
        throw new Error("SecurityError");
      },
      removeItem() {
        throw new Error("SecurityError");
      },
      setItem() {
        throw new Error("SecurityError");
      },
    };
    installStorage(blockedStorage);

    assert.doesNotThrow(() => pruneLegacyKeys(STORAGE_KEY));
    assert.doesNotThrow(() => writeKey(STORAGE_KEY, "{}"));
    const loaded = load();
    assert.equal(loaded.shows.length, SEED_SHOWS.length);
    const reset = resetSeed();
    assert.equal(reset.shows.length, SEED_SHOWS.length);
  });
});
