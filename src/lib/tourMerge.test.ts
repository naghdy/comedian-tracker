import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Show } from "../types";
import {
  collapseNightsForComedian,
  diffComedianShows,
  formatRefreshMarkdown,
  mergeComedianShows,
  validateSeedShows,
} from "./tourMerge";

describe("mergeComedianShows", () => {
  it("preserves legacy IDs, existing start times, and curator notes on replace mode", () => {
    const existing: Show[] = [
      {
        id: "as-2026-09-25-westnyack",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        country: "US",
        date: "2026-09-25",
        time: "19:30",
        notes: "Curator verified early show",
        ticketUrl: "https://old.example.com",
        source: "listed",
      },
      {
        id: "as-2026-11-06-birmingham-al",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Stardome Comedy Club",
        city: "Birmingham, AL",
        region: "AL",
        country: "US",
        date: "2026-11-06",
        source: "listed",
      },
    ];

    const incoming: Show[] = [
      {
        id: "as-2026-09-25-west-nyack",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        country: "US",
        date: "2026-09-25",
        ticketUrl: "https://laylo.example.com/nyack",
        source: "listed",
      },
      {
        id: "as-2027-01-15-austin",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Comedy Mothership",
        city: "Austin",
        region: "TX",
        country: "US",
        date: "2027-01-15",
        source: "listed",
      },
    ];

    const merged = mergeComedianShows(existing, incoming, {
      mode: "replace",
      idPrefix: "as",
      comedianName: "Andrew Schulz",
    });

    assert.equal(merged.length, 2);
    // Legacy ID, time, and notes preserved
    assert.equal(merged[0].id, "as-2026-09-25-westnyack");
    assert.equal(merged[0].time, "19:30");
    assert.equal(merged[0].notes, "Curator verified early show");
    assert.equal(merged[0].ticketUrl, "https://laylo.example.com/nyack");
    // Dropped night removed only because official replace source omitted it; new night added
    assert.equal(merged[1].id, "as-2027-01-15-austin");
  });

  it("keeps existing nights intact when incoming is empty (e.g. failed fetch)", () => {
    const existing: Show[] = [
      {
        id: "mj-2027-01-15-calgary",
        comedianId: "morgan-jay",
        title: "Morgan Jay",
        venue: "Grey Eagle",
        city: "Calgary",
        date: "2027-01-15",
        source: "listed",
      },
    ];
    const merged = mergeComedianShows(existing, [], {
      mode: "replace",
      idPrefix: "mj",
      comedianName: "Morgan Jay",
    });
    assert.deepEqual(merged, existing);
  });

  it("merges new nights without deleting existing ones in merge mode", () => {
    const existing: Show[] = [
      {
        id: "dc-2026-11-06-nyc",
        comedianId: "dave-chappelle",
        title: "Dave Chappelle: Karmageddon",
        venue: "Madison Square Garden",
        city: "New York",
        date: "2026-11-06",
        time: "19:30",
        notes: "NY Comedy Festival",
        source: "listed",
      },
    ];
    const incoming: Show[] = [
      {
        id: "dc-2027-03-01-chicago",
        comedianId: "dave-chappelle",
        title: "Dave Chappelle",
        venue: "United Center",
        city: "Chicago",
        date: "2027-03-01",
        time: "20:00",
        source: "listed",
      },
    ];
    const merged = mergeComedianShows(existing, incoming, {
      mode: "merge",
      idPrefix: "dc",
      comedianName: "Dave Chappelle",
    });
    assert.equal(merged.length, 2);
    assert.equal(merged[0].id, "dc-2026-11-06-nyc");
    assert.equal(merged[1].id, "dc-2027-03-01-chicago");
  });
});

describe("collapseNightsForComedian", () => {
  it("keeps earliest showtime per comedian per calendar night", () => {
    const shows: Show[] = [
      {
        id: "ja-2027-01-23-san-francisco-late",
        comedianId: "jeff-arcuri",
        title: "Jeff Arcuri",
        venue: "Cobb's",
        city: "San Francisco",
        date: "2027-01-23",
        time: "21:30",
        source: "listed",
      },
      {
        id: "ja-2027-01-23-san-francisco-early",
        comedianId: "jeff-arcuri",
        title: "Jeff Arcuri",
        venue: "Cobb's",
        city: "San Francisco",
        date: "2027-01-23",
        time: "18:00",
        source: "listed",
      },
    ];
    const collapsed = collapseNightsForComedian(shows);
    assert.equal(collapsed.length, 1);
    assert.equal(collapsed[0].time, "18:00");
  });
});

describe("validateSeedShows", () => {
  const roster = [{ id: "morgan-jay" }];

  it("catches invalid dates, duplicates, unknown comedians, sample rows, and missing city pins", () => {
    const badShows: Show[] = [
      {
        id: "mj-bad-date",
        comedianId: "morgan-jay",
        title: "Morgan Jay",
        venue: "Club",
        city: "AtlantisNowhereVille",
        date: "2027-02-30",
        source: "listed",
      },
      {
        id: "mj-dup",
        comedianId: "morgan-jay",
        title: "Morgan Jay",
        venue: "Club",
        city: "New York",
        date: "2027-03-01",
        source: "listed",
      },
      {
        id: "mj-dup-2",
        comedianId: "morgan-jay",
        title: "Morgan Jay",
        venue: "Club",
        city: "New York",
        date: "2027-03-01",
        source: "sample",
      },
      {
        id: "unknown-comedian",
        comedianId: "not-on-roster",
        title: "Test",
        venue: "Club",
        city: "New York",
        date: "2027-03-02",
        source: "listed",
      },
    ];

    const result = validateSeedShows(badShows, roster);
    assert.ok(result.errors.some((e) => e.includes("Invalid YYYY-MM-DD")));
    assert.ok(result.errors.some((e) => e.includes("Duplicate calendar night")));
    assert.ok(result.errors.some((e) => e.includes("Sample/placeholder")));
    assert.ok(result.errors.some((e) => e.includes("Unknown comedianId")));
    assert.equal(result.missingCityPins.length, 1);
    assert.equal(result.missingCityPins[0].city, "AtlantisNowhereVille");
  });
});

describe("formatRefreshMarkdown", () => {
  it("summarizes added nights, missing city pins, and skipped manual sources", () => {
    const addedShow: Show = {
      id: "mj-2027-07-01-austin",
      comedianId: "morgan-jay",
      title: "Morgan Jay",
      venue: "Paramount Theatre",
      city: "Austin",
      region: "TX",
      date: "2027-07-01",
      time: "19:00",
      source: "listed",
    };
    const md = formatRefreshMarkdown({
      generatedAt: "2026-12-10",
      changedFiles: ["data/morgan-jay-shows.json"],
      requiresCuratorReview: true,
      validation: {
        errors: [],
        missingCityPins: [{ id: "mj-2027-07-02-nowhere", comedianId: "morgan-jay", city: "Nowhere" }],
      },
      comedians: [
        {
          comedianId: "morgan-jay",
          comedianName: "Morgan Jay",
          seedFile: "data/morgan-jay-shows.json",
          beforeCount: 47,
          afterCount: 48,
          sourcesChecked: ["seated (48 nights)"],
          manualSources: [],
          skippedSources: [],
          skippedAmbiguous: [],
          errors: [],
          diff: diffComedianShows("morgan-jay", [], [addedShow]),
        },
        {
          comedianId: "zarna-garg",
          comedianName: "Zarna Garg",
          seedFile: "data/zarna-garg-shows.json",
          beforeCount: 30,
          afterCount: 30,
          sourcesChecked: ["manual (skipped)"],
          manualSources: [{ url: "https://zarnagarg.com/tickets/", reason: "Bandsintown JS widget" }],
          skippedSources: [],
          skippedAmbiguous: [],
          errors: [],
          diff: diffComedianShows("zarna-garg", [], []),
        },
      ],
    });

    assert.match(md, /Added nights:\*\* 1/);
    assert.match(md, /Curator review required:\*\* Yes/);
    assert.match(md, /Nowhere/);
    assert.match(md, /Zarna Garg.*Bandsintown JS widget/);
  });
});
