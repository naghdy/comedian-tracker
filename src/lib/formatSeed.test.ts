import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  formatCitiesFile,
  formatShowsFile,
  REQUIRED_SHOW_FIELDS,
  sortCities,
  sortShows,
  validateCities,
  validateShow,
  validateShowsFile,
  type ShowsSeedFile,
} from "./formatSeed";
import type { CityCoord, Show } from "../types";
import showSeed from "../../data/shows.json";
import jeffArcuriShows from "../../data/jeff-arcuri-shows.json";
import chrisDeliaShows from "../../data/chris-delia-shows.json";
import citiesSeed from "../../data/cities.json";

function makeShow(overrides: Partial<Show> = {}): Show {
  return {
    id: "cd-2026-11-28-san-diego",
    comedianId: "chris-delia",
    title: "Chris D'Elia",
    venue: "The Legacy Performance Institute",
    city: "San Diego",
    date: "2026-11-28",
    ...overrides,
  };
}

describe("formatShowsFile", () => {
  it("sorts shows by date and id and is idempotent", () => {
    const input: ShowsSeedFile = {
      generatedAt: "2026-12-07",
      sourceNotes: "Verified listings.",
      shows: [
        makeShow({ id: "ja-2026-12-05-huntsville", date: "2026-12-05" }),
        makeShow({ id: "cd-2026-11-28-san-diego", date: "2026-11-28" }),
        makeShow({ id: "ab-2026-11-28-austin", date: "2026-11-28" }),
      ],
    };

    const firstPass = formatShowsFile(input);
    const parsed = JSON.parse(firstPass) as ShowsSeedFile;

    assert.deepEqual(
      parsed.shows.map((s) => s.id),
      [
        "ab-2026-11-28-austin",
        "cd-2026-11-28-san-diego",
        "ja-2026-12-05-huntsville",
      ],
    );
    assert.equal(formatShowsFile(parsed), firstPass);
    assert.ok(firstPass.endsWith("\n"));
  });

  it("preserves optional fields such as time, ticketUrl, region, country, and notes", () => {
    const input: ShowsSeedFile = {
      generatedAt: "2026-12-07",
      sourceNotes: "Test",
      shows: [
        makeShow({
          id: "sa-2027-04-02-sugar-land",
          comedianId: "andrew-santino",
          title: "Stepdads with Adam Ray",
          venue: "Smart Financial Centre",
          city: "Sugar Land",
          region: "TX",
          country: "US",
          date: "2027-04-02",
          time: "20:00",
          ticketUrl: "https://example.com/tickets/sugar-land",
          notes: "Co-headlining with Adam Ray",
          source: "listed",
        }),
      ],
    };

    const formatted = formatShowsFile(input);
    const parsed = JSON.parse(formatted) as ShowsSeedFile;
    const [row] = parsed.shows;

    assert.equal(row.time, "20:00");
    assert.equal(row.ticketUrl, "https://example.com/tickets/sugar-land");
    assert.equal(row.region, "TX");
    assert.equal(row.country, "US");
    assert.equal(row.notes, "Co-headlining with Adam Ray");
    assert.equal(row.source, "listed");
  });

  it("preserves legacy hand-written id tokens in data/shows.json without rewriting them", () => {
    const legacyIds = [
      "dc-2026-11-06-nyc",
      "dc-2026-11-07-nyc",
      "as-2026-09-25-westnyack",
      "rg-2026-09-14-stalbans",
      "rg-2026-12-10-newcastle",
      "mg-2026-11-07-sandiego",
      "mg-2027-01-08-slc",
    ];

    const formatted = formatShowsFile(showSeed as ShowsSeedFile);
    const parsed = JSON.parse(formatted) as ShowsSeedFile;
    const formattedIds = new Set(parsed.shows.map((s) => s.id));

    for (const id of legacyIds) {
      assert.ok(formattedIds.has(id), `Expected legacy id "${id}" to be preserved`);
    }
  });

  it("does not mutate the input shows array", () => {
    const shows = [
      makeShow({ id: "b", date: "2026-12-02" }),
      makeShow({ id: "a", date: "2026-12-01" }),
    ];
    const sorted = sortShows(shows);

    assert.deepEqual(shows.map((s) => s.id), ["b", "a"]);
    assert.deepEqual(sorted.map((s) => s.id), ["a", "b"]);
  });
});

describe("validateShow and validateShowsFile", () => {
  it("reports validation errors when any required Show field is missing or blank", () => {
    for (const field of REQUIRED_SHOW_FIELDS) {
      const missing: Record<string, unknown> = { ...makeShow() };
      delete missing[field];
      const errorsMissing = validateShow(missing, 0);
      assert.ok(
        errorsMissing.some((msg) => msg.includes(`"${field}"`)),
        `Expected error for missing "${field}", got: ${errorsMissing.join("; ")}`,
      );

      const blank: Record<string, unknown> = { ...makeShow(), [field]: "   " };
      const errorsBlank = validateShow(blank, 0);
      assert.ok(
        errorsBlank.some((msg) => msg.includes(`"${field}"`)),
        `Expected error for blank "${field}", got: ${errorsBlank.join("; ")}`,
      );
    }
  });

  it("rejects malformed dates and duplicate show ids", () => {
    const badDate = makeShow({ date: "11/28/2026" });
    assert.ok(validateShow(badDate).some((msg) => msg.includes("invalid date")));

    const dupFile: ShowsSeedFile = {
      shows: [makeShow({ id: "dup-1" }), makeShow({ id: "dup-1", date: "2026-11-29" })],
    };
    const errors = validateShowsFile(dupFile);
    assert.ok(errors.some((msg) => msg.includes("duplicate id")));

    assert.throws(() => formatShowsFile(dupFile), /Invalid shows seed file/);
  });

  it("validates committed show seed files cleanly", () => {
    assert.deepEqual(validateShowsFile(showSeed), []);
    assert.deepEqual(validateShowsFile(jeffArcuriShows), []);
    assert.deepEqual(validateShowsFile(chrisDeliaShows), []);
  });
});

describe("formatCitiesFile", () => {
  it("sorts cities alphabetically, formats one compact JSON object per line, and is idempotent", () => {
    const input: CityCoord[] = [
      { city: "Zurich", lat: 47.3769, lng: 8.5417, aliases: ["zurich, switzerland"] },
      { city: "Aberdeen", lat: 57.1497, lng: -2.0943, aliases: ["aberdeen, uk"] },
      { city: "Basingstoke", lat: 51.2667, lng: -1.0876 },
    ];

    const firstPass = formatCitiesFile(input);
    const lines = firstPass.trimEnd().split("\n");

    assert.equal(lines[0], "[");
    assert.equal(lines[1], `  ${JSON.stringify(input[1])},`);
    assert.equal(lines[2], `  ${JSON.stringify(input[2])},`);
    assert.equal(lines[3], `  ${JSON.stringify(input[0])}`);
    assert.equal(lines[4], "]");

    const parsed = JSON.parse(firstPass) as CityCoord[];
    assert.equal(formatCitiesFile(parsed), firstPass);
    assert.deepEqual(
      sortCities(input).map((c) => c.city),
      ["Aberdeen", "Basingstoke", "Zurich"],
    );
  });

  it("rejects malformed city rows and validates committed data/cities.json", () => {
    assert.ok(
      validateCities([{ city: "", lat: 10, lng: 20 }]).some((msg) =>
        msg.includes('"city"'),
      ),
    );
    assert.ok(
      validateCities([{ city: "Austin", lat: Number.NaN, lng: -97.7 }]).some(
        (msg) => msg.includes('"lat"'),
      ),
    );
    assert.throws(
      () => formatCitiesFile([{ city: "Austin", lat: 30, lng: Number.POSITIVE_INFINITY }]),
      /Invalid cities file/,
    );
    assert.deepEqual(validateCities(citiesSeed), []);
  });
});
