import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Show } from "../types";
import {
  isShowFileName,
  mergeLayloShows,
  validateSeedShows,
} from "./refreshTours";

function makeShow(overrides: Partial<Show> = {}): Show {
  return {
    id: "as-2026-12-11-columbus",
    comedianId: "andrew-schulz",
    title: "Andrew Schulz",
    venue: "Funny Bone",
    city: "Columbus",
    region: "OH",
    country: "US",
    date: "2026-12-11",
    ticketUrl: "https://example.com/tickets",
    source: "listed",
    ...overrides,
  };
}

describe("isShowFileName", () => {
  it("matches shows.json and *-shows.json only", () => {
    assert.equal(isShowFileName("shows.json"), true);
    assert.equal(isShowFileName("jeff-arcuri-shows.json"), true);
    assert.equal(isShowFileName("morgan-jay-shows.json"), true);
    assert.equal(isShowFileName("comedians.json"), false);
    assert.equal(isShowFileName("cities.json"), false);
    assert.equal(isShowFileName("laylo-drops.json"), false);
    assert.equal(isShowFileName("venue-pages.json"), false);
  });
});

describe("mergeLayloShows", () => {
  it("preserves verified time, notes, and custom IDs on matched nights", () => {
    const existing: Show[] = [
      makeShow({
        id: "as-2026-09-25-westnyack",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        date: "2026-09-25",
        notes: "Sold out early",
      }),
      makeShow({
        id: "as-2026-12-11-columbus",
        venue: "Funny Bone",
        city: "Columbus",
        region: "OH",
        date: "2026-12-11",
        time: "19:00",
      }),
    ];

    const incoming: Show[] = [
      makeShow({
        id: "as-2026-09-25-west-nyack",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        date: "2026-09-25",
        ticketUrl: "https://levitylive.com/nyack/updated",
      }),
      makeShow({
        id: "as-2026-12-11-columbus",
        venue: "Funny Bone",
        city: "Columbus",
        region: "OH",
        date: "2026-12-11",
      }),
    ];

    const merged = mergeLayloShows(existing, incoming);
    assert.equal(merged.length, 2);
    assert.equal(merged[0]?.id, "as-2026-09-25-westnyack");
    assert.equal(merged[0]?.notes, "Sold out early");
    assert.equal(merged[0]?.ticketUrl, "https://levitylive.com/nyack/updated");
    assert.equal("time" in merged[0]!, false);

    assert.equal(merged[1]?.id, "as-2026-12-11-columbus");
    assert.equal(merged[1]?.time, "19:00");
    assert.equal("notes" in merged[1]!, false);
  });

  it("falls back to (comedianId, date, city) when Laylo updates a venue name", () => {
    const existing: Show[] = [
      makeShow({
        id: "as-2026-09-25-westnyack",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        date: "2026-09-25",
        time: "19:30",
        notes: "Verified from venue site",
      }),
    ];

    const incoming: Show[] = [
      makeShow({
        id: "as-2026-09-25-west-nyack",
        venue: "Levity Live Comedy Club",
        city: "West Nyack",
        region: "NY",
        date: "2026-09-25",
      }),
    ];

    const merged = mergeLayloShows(existing, incoming);
    assert.equal(merged.length, 1);
    assert.equal(merged[0]?.id, "as-2026-09-25-westnyack");
    assert.equal(merged[0]?.venue, "Levity Live Comedy Club");
    assert.equal(merged[0]?.time, "19:30");
    assert.equal(merged[0]?.notes, "Verified from venue site");
  });

  it("adds new nights and drops removed nights", () => {
    const existing: Show[] = [
      makeShow({
        id: "as-2026-11-06-birmingham-al",
        venue: "Stardome Comedy Club",
        city: "Birmingham, AL",
        region: "AL",
        date: "2026-11-06",
      }),
      makeShow({
        id: "as-2026-11-07-birmingham-al",
        venue: "Stardome Comedy Club",
        city: "Birmingham, AL",
        region: "AL",
        date: "2026-11-07",
      }),
    ];

    const incoming: Show[] = [
      makeShow({
        id: "as-2026-11-07-birmingham-al",
        venue: "Stardome Comedy Club",
        city: "Birmingham, AL",
        region: "AL",
        date: "2026-11-07",
      }),
      makeShow({
        id: "as-2027-02-05-austin",
        venue: "Comedy Mothership",
        city: "Austin",
        region: "TX",
        date: "2027-02-05",
      }),
    ];

    const merged = mergeLayloShows(existing, incoming);
    assert.deepEqual(
      merged.map((s) => s.id),
      ["as-2026-11-07-birmingham-al", "as-2027-02-05-austin"],
    );
  });

  it("prefers incoming time and notes when explicitly provided", () => {
    const existing: Show[] = [
      makeShow({
        time: "19:00",
        notes: "Old note",
      }),
    ];
    const incoming: Show[] = [
      makeShow({
        time: "20:00",
        notes: "New note",
      }),
    ];

    const merged = mergeLayloShows(existing, incoming);
    assert.equal(merged[0]?.time, "20:00");
    assert.equal(merged[0]?.notes, "New note");
  });

  it("stamps firstSeenAt and updatedAt on new rows and preserves them when matched rows are unchanged", () => {
    const existing: Show[] = [
      makeShow({
        id: "as-2026-12-11-columbus",
        time: "19:00",
        notes: "Verified from club",
        firstSeenAt: "2026-11-19",
        updatedAt: "2026-11-30",
      }),
    ];
    const incoming: Show[] = [
      makeShow({
        id: "as-2026-12-11-columbus",
        // incoming omits time and notes; preserved from existing so no significant change
      }),
      makeShow({
        id: "as-2027-02-05-austin",
        venue: "Comedy Mothership",
        city: "Austin",
        region: "TX",
        date: "2027-02-05",
      }),
    ];

    const merged = mergeLayloShows(existing, incoming, "2026-12-13");
    assert.equal(merged[0]?.firstSeenAt, "2026-11-19");
    assert.equal(merged[0]?.updatedAt, "2026-11-30");
    assert.equal(merged[1]?.firstSeenAt, "2026-12-13");
    assert.equal(merged[1]?.updatedAt, "2026-12-13");
  });

  it("preserves firstSeenAt and bumps updatedAt only when significant fields change", () => {
    const existing: Show[] = [
      makeShow({
        id: "as-2026-12-11-columbus",
        venue: "Funny Bone",
        ticketUrl: "https://example.com/tickets",
        notes: "Original note",
        firstSeenAt: "2026-11-19",
        updatedAt: "2026-11-19",
      }),
      makeShow({
        id: "as-2026-12-12-columbus",
        date: "2026-12-12",
        venue: "Funny Bone",
        ticketUrl: "https://example.com/tickets-old",
        firstSeenAt: "2026-11-19",
        updatedAt: "2026-11-19",
      }),
    ];

    const incoming: Show[] = [
      // Only notes changed (non-significant) -> updatedAt stays 2026-11-19
      makeShow({
        id: "as-2026-12-11-columbus",
        venue: "Funny Bone",
        ticketUrl: "https://example.com/tickets",
        notes: "Updated note",
      }),
      // ticketUrl changed (significant) -> updatedAt bumps to 2026-12-13
      makeShow({
        id: "as-2026-12-12-columbus",
        date: "2026-12-12",
        venue: "Funny Bone",
        ticketUrl: "https://example.com/tickets-new",
      }),
    ];

    const merged = mergeLayloShows(existing, incoming, "2026-12-13");
    assert.equal(merged[0]?.firstSeenAt, "2026-11-19");
    assert.equal(merged[0]?.updatedAt, "2026-11-19");
    assert.equal(merged[1]?.firstSeenAt, "2026-11-19");
    assert.equal(merged[1]?.updatedAt, "2026-12-13");
  });
});

describe("validateSeedShows", () => {
  const roster = ["andrew-schulz", "jeff-arcuri", "dave-chappelle"];

  it("accepts non-empty Andrew Schulz counts other than 15", () => {
    const single = validateSeedShows([makeShow()], roster);
    assert.equal(single.ok, true);
    assert.equal(single.schulzCount, 1);
    assert.deepEqual(single.errors, []);

    const sixteen = Array.from({ length: 16 }, (_, idx) =>
      makeShow({
        id: `as-2026-10-${String(idx + 1).padStart(2, "0")}-columbus`,
        date: `2026-10-${String(idx + 1).padStart(2, "0")}`,
      }),
    );
    const result = validateSeedShows(sixteen, roster);
    assert.equal(result.ok, true);
    assert.equal(result.schulzCount, 16);
  });

  it("rejects zero Andrew Schulz nights", () => {
    const shows = [
      makeShow({
        id: "ja-2026-10-01-chicago",
        comedianId: "jeff-arcuri",
        title: "Jeff Arcuri",
        venue: "Zanies",
        city: "Chicago",
        date: "2026-10-01",
      }),
    ];
    const result = validateSeedShows(shows, roster);
    assert.equal(result.ok, false);
    assert.equal(result.schulzCount, 0);
    assert.ok(result.errors.some((e) => e.includes("Andrew Schulz")));
  });

  it("rejects missing required fields", () => {
    const shows: Partial<Show>[] = [
      makeShow(),
      makeShow({ id: "missing-title", title: "" }),
      makeShow({ id: "missing-venue", venue: "   " }),
      makeShow({ id: "missing-city", city: "" }),
      makeShow({ id: "missing-date", date: "" }),
    ];
    const result = validateSeedShows(shows, roster);
    assert.equal(result.ok, false);
    assert.deepEqual(result.incompleteShowIds, [
      "missing-title",
      "missing-venue",
      "missing-city",
      "missing-date",
    ]);
  });

  it("rejects invalid YYYY-MM-DD dates", () => {
    const shows = [
      makeShow(),
      makeShow({ id: "bad-format", date: "2026-9-1" }),
      makeShow({ id: "impossible-date", date: "2026-02-30" }),
      makeShow({ id: "non-date", date: "Dec 11, 2026" }),
    ];
    const result = validateSeedShows(shows, roster);
    assert.equal(result.ok, false);
    assert.deepEqual(result.invalidDateIds, [
      "bad-format",
      "impossible-date",
      "non-date",
    ]);
  });

  it("rejects unknown comedianId", () => {
    const shows = [
      makeShow(),
      makeShow({
        id: "xx-2026-10-01-boston",
        comedianId: "unknown-comic",
      }),
    ];
    const result = validateSeedShows(shows, roster);
    assert.equal(result.ok, false);
    assert.deepEqual(result.unknownComedianIds, ["xx-2026-10-01-boston"]);
  });

  it("rejects duplicate IDs across files", () => {
    const fileA = [makeShow({ id: "as-2026-12-11-columbus" })];
    const fileB = [
      makeShow({
        id: "as-2026-12-11-columbus",
        comedianId: "jeff-arcuri",
        title: "Jeff Arcuri",
      }),
    ];
    const result = validateSeedShows([...fileA, ...fileB], roster);
    assert.equal(result.ok, false);
    assert.deepEqual(result.duplicateIds, ["as-2026-12-11-columbus"]);
  });
});
