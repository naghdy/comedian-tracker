import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_SHARED_SAVED_IDS,
  VIEW_STATE_KEY,
  buildSearchFromViewState,
  isValidIsoDate,
  loadInitialViewState,
  parseViewStateFromSearch,
  readStoredViewState,
  writeStoredViewState,
  type ViewState,
} from "./viewState";

const VALID_IDS = new Set(["jeff-arcuri", "mo-amer", "ricky-gervais", "chris-delia"]);
const TODAY = "2026-12-10";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem(key: string) {
      return data.has(key) ? data.get(key)! : null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
    dump() {
      return Object.fromEntries(data.entries());
    },
  };
}

function throwingStorage() {
  return {
    getItem(): string | null {
      throw new Error("SecurityError: storage blocked");
    },
    setItem(): void {
      throw new Error("SecurityError: storage blocked");
    },
    removeItem(): void {
      throw new Error("SecurityError: storage blocked");
    },
  };
}

describe("isValidIsoDate", () => {
  it("accepts valid calendar dates and rejects malformed or impossible dates", () => {
    assert.equal(isValidIsoDate("2026-12-10"), true);
    assert.equal(isValidIsoDate("2028-02-29"), true); // leap year
    assert.equal(isValidIsoDate("2026-02-29"), false); // non-leap year
    assert.equal(isValidIsoDate("2026-13-01"), false);
    assert.equal(isValidIsoDate("2026-00-10"), false);
    assert.equal(isValidIsoDate("not-a-date"), false);
    assert.equal(isValidIsoDate(""), false);
  });
});

describe("parseViewStateFromSearch", () => {
  it("parses comedians, city, and trip parameters", () => {
    const parsed = parseViewStateFromSearch(
      "?comedians=jeff-arcuri,mo-amer&city=Houston&tripCity=Houston&tripFrom=2026-12-15&tripTo=2026-12-22",
      VALID_IDS,
      TODAY,
    );
    assert.deepEqual(parsed, {
      selectedIds: ["jeff-arcuri", "mo-amer"],
      cityFilter: "Houston",
      trip: {
        city: "Houston",
        start: "2026-12-15",
        end: "2026-12-22",
      },
    });
  });

  it("supports legacy ?comedian=<id> SEO links", () => {
    const parsed = parseViewStateFromSearch("?comedian=jeff-arcuri", VALID_IDS, TODAY);
    assert.deepEqual(parsed, {
      selectedIds: ["jeff-arcuri"],
      cityFilter: "",
      trip: null,
    });
  });

  it("drops unknown and duplicate comedian IDs", () => {
    const parsed = parseViewStateFromSearch(
      "?comedians=unknown-comic,jeff-arcuri,jeff-arcuri,mo-amer",
      VALID_IDS,
      TODAY,
    );
    assert.deepEqual(parsed?.selectedIds, ["jeff-arcuri", "mo-amer"]);
  });

  it("prunes expired trips while keeping comedian and city filters", () => {
    const parsed = parseViewStateFromSearch(
      "?comedians=jeff-arcuri&city=Houston&tripCity=Houston&tripFrom=2026-11-01&tripTo=2026-11-08",
      VALID_IDS,
      TODAY,
    );
    assert.deepEqual(parsed, {
      selectedIds: ["jeff-arcuri"],
      cityFilter: "Houston",
      trip: null,
    });
  });

  it("keeps trips whose end date is today and normalizes inverted ranges", () => {
    const parsed = parseViewStateFromSearch(
      "?tripCity=Austin&tripFrom=2026-12-10&tripTo=2026-12-08",
      VALID_IDS,
      TODAY,
    );
    assert.deepEqual(parsed, {
      selectedIds: [],
      cityFilter: "",
      trip: {
        city: "Austin",
        start: "2026-12-08",
        end: "2026-12-10",
      },
    });
  });

  it("discards trips with invalid ISO dates and returns null when nothing valid remains", () => {
    const parsed = parseViewStateFromSearch(
      "?tripCity=Austin&tripFrom=2026-02-31&tripTo=2026-12-20",
      VALID_IDS,
      TODAY,
    );
    assert.equal(parsed, null);
  });

  it("parses ?saved= show IDs validated against validShowIds and drops unknown, duplicate, or malformed IDs", () => {
    const validShows = new Set(["rg-2027-04-09-new-york", "zg-2026-12-31-new-york"]);
    const parsed = parseViewStateFromSearch(
      "?saved=zg-2026-12-31-new-york,unknown-id,rg-2027-04-09-new-york,zg-2026-12-31-new-york,bad%20id!,%3Cscript%3E",
      VALID_IDS,
      TODAY,
      validShows,
    );
    assert.deepEqual(parsed, {
      selectedIds: [],
      cityFilter: "",
      trip: null,
      savedShowIds: ["zg-2026-12-31-new-york", "rg-2027-04-09-new-york"],
    });
  });

  it("returns null when ?saved= contains only unknown or past show IDs", () => {
    const validShows = new Set(["rg-2027-04-09-new-york"]);
    const parsed = parseViewStateFromSearch(
      "?saved=past-show-id,nonexistent-id",
      VALID_IDS,
      TODAY,
      validShows,
    );
    assert.equal(parsed, null);
  });

  it("caps parsed ?saved= show IDs at MAX_SHARED_SAVED_IDS (50)", () => {
    const ids = Array.from({ length: 65 }, (_, i) => `show-${i + 1}`);
    const validShows = new Set(ids);
    const parsed = parseViewStateFromSearch(
      `?saved=${ids.join(",")}`,
      VALID_IDS,
      TODAY,
      validShows,
    );
    assert.equal(parsed?.savedShowIds?.length, MAX_SHARED_SAVED_IDS);
    assert.equal(parsed?.savedShowIds?.[0], "show-1");
    assert.equal(parsed?.savedShowIds?.[MAX_SHARED_SAVED_IDS - 1], `show-${MAX_SHARED_SAVED_IDS}`);
  });
});

describe("buildSearchFromViewState", () => {
  it("serializes active filters and preserves unrelated query parameters", () => {
    const state: ViewState = {
      selectedIds: ["jeff-arcuri", "mo-amer"],
      cityFilter: "Houston",
      trip: { city: "Houston", start: "2026-12-15", end: "2026-12-22" },
    };
    const search = buildSearchFromViewState(state, "?utm_source=newsletter&comedian=chris-delia");
    const params = new URLSearchParams(search);
    assert.equal(params.get("utm_source"), "newsletter");
    assert.equal(params.get("comedian"), null);
    assert.equal(params.get("comedians"), "jeff-arcuri,mo-amer");
    assert.equal(params.get("city"), "Houston");
    assert.equal(params.get("tripCity"), "Houston");
    assert.equal(params.get("tripFrom"), "2026-12-15");
    assert.equal(params.get("tripTo"), "2026-12-22");
  });

  it("serializes savedShowIds capped at 50 and removes saved when cleared", () => {
    const ids = Array.from({ length: 60 }, (_, i) => `show-${i + 1}`);
    const search = buildSearchFromViewState(
      { selectedIds: [], cityFilter: "", trip: null, savedShowIds: [...ids, "show-1"] },
      "?utm_source=share",
    );
    const params = new URLSearchParams(search);
    assert.equal(params.get("utm_source"), "share");
    const serialized = params.get("saved")?.split(",") ?? [];
    assert.equal(serialized.length, MAX_SHARED_SAVED_IDS);
    assert.equal(serialized[0], "show-1");
    assert.equal(serialized[MAX_SHARED_SAVED_IDS - 1], `show-${MAX_SHARED_SAVED_IDS}`);

    const cleared = buildSearchFromViewState(
      { selectedIds: [], cityFilter: "", trip: null },
      search,
    );
    assert.equal(cleared, "?utm_source=share");
  });

  it("removes all managed query parameters when filters are cleared", () => {
    const search = buildSearchFromViewState(
      { selectedIds: [], cityFilter: "", trip: null },
      "?comedians=jeff-arcuri&city=Houston&tripCity=Houston&tripFrom=2026-12-15&tripTo=2026-12-22&saved=show-1,show-2",
    );
    assert.equal(search, "");
  });
});

describe("localStorage read/write and loadInitialViewState precedence", () => {
  it("gives valid URL parameters precedence over localStorage", () => {
    const storage = memoryStorage({
      [VIEW_STATE_KEY]: JSON.stringify({
        selectedIds: ["ricky-gervais"],
        cityFilter: "London",
        trip: { city: "London", start: "2026-12-12", end: "2026-12-19" },
      }),
    });

    const loaded = loadInitialViewState({
      search: "?comedians=jeff-arcuri,mo-amer&city=Houston",
      validIds: VALID_IDS,
      today: TODAY,
      storage,
    });

    assert.equal(loaded.source, "url");
    assert.deepEqual(loaded.state, {
      selectedIds: ["jeff-arcuri", "mo-amer"],
      cityFilter: "Houston",
      trip: null,
    });
  });

  it("falls back to localStorage when URL has no valid filter params", () => {
    const storage = memoryStorage({
      [VIEW_STATE_KEY]: JSON.stringify({
        selectedIds: ["jeff-arcuri", "removed-comic"],
        cityFilter: "Denver",
        trip: { city: "Denver", start: "2026-11-01", end: "2026-11-05" },
      }),
    });

    const loaded = loadInitialViewState({
      search: "?comedian=nonexistent",
      validIds: VALID_IDS,
      today: TODAY,
      storage,
    });

    assert.equal(loaded.source, "storage");
    assert.deepEqual(loaded.state, {
      selectedIds: ["jeff-arcuri"],
      cityFilter: "Denver",
      trip: null, // expired trip pruned while filters remain
    });
  });

  it("handles malformed JSON and wrong shapes in localStorage gracefully", () => {
    const badJson = memoryStorage({ [VIEW_STATE_KEY]: "{not-json" });
    assert.equal(readStoredViewState(VALID_IDS, TODAY, badJson), null);

    const wrongShape = memoryStorage({ [VIEW_STATE_KEY]: JSON.stringify([1, 2, 3]) });
    assert.equal(readStoredViewState(VALID_IDS, TODAY, wrongShape), null);

    const mixedGarbage = memoryStorage({
      [VIEW_STATE_KEY]: JSON.stringify({
        selectedIds: "jeff-arcuri",
        cityFilter: 42,
        trip: { city: "Houston", start: "bad", end: "2026-12-20" },
      }),
    });
    assert.equal(readStoredViewState(VALID_IDS, TODAY, mixedGarbage), null);
  });

  it("does not throw when localStorage is blocked in a private browser", () => {
    const blocked = throwingStorage();
    const loaded = loadInitialViewState({
      search: "",
      validIds: VALID_IDS,
      today: TODAY,
      storage: blocked,
    });
    assert.equal(loaded.source, "default");
    assert.deepEqual(loaded.state, { selectedIds: [], cityFilter: "", trip: null });

    const wrote = writeStoredViewState(
      { selectedIds: ["jeff-arcuri"], cityFilter: "", trip: null },
      blocked,
    );
    assert.equal(wrote, false);
  });

  it("removes the storage key when writing empty view state", () => {
    const storage = memoryStorage();
    assert.equal(
      writeStoredViewState(
        { selectedIds: ["jeff-arcuri"], cityFilter: "Houston", trip: null },
        storage,
      ),
      true,
    );
    assert.ok(storage.getItem(VIEW_STATE_KEY));

    assert.equal(
      writeStoredViewState({ selectedIds: [], cityFilter: "", trip: null }, storage),
      true,
    );
    assert.equal(storage.getItem(VIEW_STATE_KEY), null);
  });
});
