import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  MAX_CITY_LENGTH,
  parseUrlState,
  serializeUrlState,
  type UrlFilterState,
} from "./urlState";

const VALID_IDS = ["mo-amer", "jeff-arcuri", "zarna-garg", "ricky-gervais"];

describe("parseUrlState", () => {
  it("parses a single comedian ID", () => {
    const state = parseUrlState("?comedian=mo-amer", VALID_IDS);
    assert.deepEqual(state, {
      selectedIds: ["mo-amer"],
      cityFilter: "",
      trip: null,
    });
  });

  it("parses comma-separated and repeated comedian IDs while deduplicating and filtering unknown IDs", () => {
    const state = parseUrlState(
      "?comedian=mo-amer,unknown-comic,jeff-arcuri,mo-amer&comedian=zarna-garg,ghost",
      VALID_IDS,
    );
    assert.deepEqual(state.selectedIds, ["mo-amer", "jeff-arcuri", "zarna-garg"]);
  });

  it("parses city and explicit tripCity with valid dates", () => {
    const state = parseUrlState(
      "?city=Austin&tripCity=Houston&from=2026-12-15&to=2026-12-22",
      VALID_IDS,
    );
    assert.deepEqual(state, {
      selectedIds: [],
      cityFilter: "Austin",
      trip: { city: "Houston", start: "2026-12-15", end: "2026-12-22" },
    });
  });

  it("falls back to city when tripCity is absent", () => {
    const state = parseUrlState(
      "?city=Denver&from=2026-12-10&to=2026-12-14",
      VALID_IDS,
    );
    assert.deepEqual(state, {
      selectedIds: [],
      cityFilter: "Denver",
      trip: { city: "Denver", start: "2026-12-10", end: "2026-12-14" },
    });
  });

  it("swaps reversed from and to dates", () => {
    const state = parseUrlState(
      "?tripCity=Chicago&from=2026-12-25&to=2026-12-18",
      VALID_IDS,
    );
    assert.deepEqual(state.trip, {
      city: "Chicago",
      start: "2026-12-18",
      end: "2026-12-25",
    });
  });

  it("ignores malformed, impossible, or incomplete trip dates", () => {
    assert.equal(
      parseUrlState("?tripCity=Boston&from=not-a-date&to=2026-12-20", VALID_IDS).trip,
      null,
    );
    assert.equal(
      parseUrlState("?tripCity=Boston&from=2026-02-30&to=2026-03-05", VALID_IDS).trip,
      null,
    );
    assert.equal(
      parseUrlState("?tripCity=Boston&from=2026-12-15", VALID_IDS).trip,
      null,
    );
    assert.equal(
      parseUrlState("?from=2026-12-15&to=2026-12-20", VALID_IDS).trip,
      null,
    );
  });

  it("caps oversized city and tripCity parameters to MAX_CITY_LENGTH", () => {
    const payload = "la".repeat(15000);
    const state = parseUrlState(
      `?city=${payload}&tripCity=${payload}&from=2026-12-15&to=2026-12-22`,
      VALID_IDS,
    );
    assert.equal(state.cityFilter.length, MAX_CITY_LENGTH);
    assert.equal(state.trip?.city.length, MAX_CITY_LENGTH);

    const exactCap = "x".repeat(MAX_CITY_LENGTH);
    const atCap = parseUrlState(
      `?city=${exactCap}&tripCity=${exactCap}&from=2026-12-15&to=2026-12-22`,
      VALID_IDS,
    );
    assert.equal(atCap.cityFilter, exactCap);
    assert.equal(atCap.trip?.city, exactCap);
  });
});

describe("serializeUrlState", () => {
  it("returns an empty string when no filters are active", () => {
    assert.equal(
      serializeUrlState({ selectedIds: [], cityFilter: "", trip: null }),
      "",
    );
    assert.equal(
      serializeUrlState({ selectedIds: [], cityFilter: "   ", trip: null }),
      "",
    );
  });

  it("round-trips comedian, city, and trip filters", () => {
    const original: UrlFilterState = {
      selectedIds: ["mo-amer", "jeff-arcuri"],
      cityFilter: "New York",
      trip: { city: "Houston", start: "2026-12-15", end: "2026-12-22" },
    };
    const search = serializeUrlState(original);
    assert.ok(search.startsWith("?"));
    assert.deepEqual(parseUrlState(search, VALID_IDS), original);
  });

  it("emits only active parameters", () => {
    const search = serializeUrlState({
      selectedIds: ["mo-amer"],
      cityFilter: "",
      trip: null,
    });
    assert.equal(search, "?comedian=mo-amer");
  });

  it("preserves non-filter query parameters when updating or clearing filters", () => {
    const withFilters = serializeUrlState(
      { selectedIds: ["mo-amer"], cityFilter: "Austin", trip: null },
      "?utm_source=share&comedian=old&ref=nav",
    );
    const params = new URLSearchParams(withFilters);
    assert.equal(params.get("utm_source"), "share");
    assert.equal(params.get("ref"), "nav");
    assert.equal(params.get("comedian"), "mo-amer");
    assert.equal(params.get("city"), "Austin");

    const cleared = serializeUrlState(
      { selectedIds: [], cityFilter: "", trip: null },
      withFilters,
    );
    assert.equal(cleared, "?utm_source=share&ref=nav");
  });
});
