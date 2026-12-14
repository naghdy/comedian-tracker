import assert from "node:assert/strict";
import { describe, it } from "node:test";
import comedianShows from "../../data/shows.json";
import {
  applyRefreshedShows,
  mergeShows,
  namesMatch,
  replaceLookupShows,
  seatgeekEventToShow,
  showDedupeKey,
  tmEventToShow,
} from "./lookupShows";
import { seedListedShows } from "./listedCalendar";
import type { Show } from "../types";

describe("namesMatch", () => {
  it("matches exact and titled events", () => {
    assert.equal(namesMatch("Jeff Arcuri", "Jeff Arcuri"), true);
    assert.equal(namesMatch("Jeff Arcuri", "Jeff Arcuri: Fresh Cut"), true);
    assert.equal(namesMatch("Jeff Arcuri", "JEFF ARCURI"), true);
  });

  it("does not match a different first+last pair", () => {
    assert.equal(namesMatch("Jeff Arcuri", "Jeff Dunham"), false);
    assert.equal(namesMatch("Jeff Arcuri", "Arcuri"), false);
  });
});

describe("seedListedShows", () => {
  it("returns upcoming Andrew Schulz nights from the 15-night Laylo calendar", () => {
    const today = "2026-12-10";
    const rows = seedListedShows({
      comedianId: "andrew-schulz",
      name: "Andrew Schulz",
      aliases: ["Andrew Schultz", "Schulz", "Schultz"],
      today,
    });
    const upcoming = comedianShows.shows.filter(
      (show) => show.comedianId === "andrew-schulz" && show.date >= today,
    );
    assert.equal(
      comedianShows.shows.filter((show) => show.comedianId === "andrew-schulz").length,
      15,
    );
    assert.equal(rows.length, upcoming.length);
    assert.deepEqual(
      rows.map((show) => show.date),
      upcoming.map((show) => show.date),
    );
    assert.equal(rows.every((show) => show.date >= today), true);
    // Columbus 11-12 Dec 2026 drop off once they pass, so count against today's upcoming rows.
    assert.equal(
      rows.filter((show) => show.city === "Columbus").length,
      upcoming.filter((show) => show.city === "Columbus").length,
    );
    assert.equal(rows.filter((show) => show.city === "New Brunswick").length, 0);
  });

  it("filters seed shows inclusively on the reference date boundary", () => {
    const baseOpts = {
      comedianId: "andrew-schulz",
      name: "Andrew Schulz",
      aliases: ["Andrew Schultz", "Schulz", "Schultz"],
    };
    const onFirstColumbusNight = seedListedShows({ ...baseOpts, today: "2026-12-11" });
    assert.equal(
      onFirstColumbusNight.filter((show) => show.city === "Columbus").length,
      2,
    );

    const onSecondColumbusNight = seedListedShows({ ...baseOpts, today: "2026-12-12" });
    assert.equal(
      onSecondColumbusNight.filter((show) => show.city === "Columbus").length,
      1,
    );
    assert.equal(
      onSecondColumbusNight.some((show) => show.date === "2026-12-12" && show.city === "Columbus"),
      true,
    );

    const afterColumbus = seedListedShows({ ...baseOpts, today: "2026-12-13" });
    assert.equal(
      afterColumbus.filter((show) => show.city === "Columbus").length,
      0,
    );
  });
});

describe("mergeShows", () => {
  const listed: Show = {
    id: "listed-1",
    comedianId: "jeff-arcuri",
    title: "Jeff Arcuri",
    venue: "The Magnolia",
    city: "El Cajon",
    date: "2027-01-19",
    source: "listed",
  };
  const lookupDup: Show = {
    ...listed,
    id: "lookup-1",
    source: "lookup",
    ticketUrl: "https://www.ticketmaster.com/event/1",
  };
  const lookupNew: Show = {
    id: "lookup-2",
    comedianId: "jeff-arcuri",
    title: "Jeff Arcuri",
    venue: "Beacon Theatre",
    city: "New York",
    date: "2027-06-05",
    source: "lookup",
  };

  it("skips the same night at the same venue", () => {
    assert.equal(showDedupeKey(listed), showDedupeKey(lookupDup));
    const merged = mergeShows([listed], [lookupDup, lookupNew]);
    assert.equal(merged.length, 2);
    assert.equal(merged[1].id, "lookup-2");
  });

  it("replaces previous lookup rows but keeps listed/user rows", () => {
    const user: Show = {
      id: "user-1",
      comedianId: "jeff-arcuri",
      title: "Jeff Arcuri",
      venue: "Local Club",
      city: "Austin",
      date: "2026-12-01",
      source: "user",
    };
    const staleLookup: Show = {
      id: "lookup-old",
      comedianId: "jeff-arcuri",
      title: "Jeff Arcuri",
      venue: "Old Room",
      city: "Miami",
      date: "2026-10-01",
      source: "lookup",
    };
    const next = replaceLookupShows([listed, user, staleLookup], "jeff-arcuri", [
      lookupNew,
    ]);
    assert.equal(
      next.some((show) => show.id === "lookup-old"),
      false,
    );
    assert.equal(next.some((show) => show.id === "listed-1"), true);
    assert.equal(next.some((show) => show.id === "user-1"), true);
    assert.equal(next.some((show) => show.id === "lookup-2"), true);
  });

  it("reapplies seed listed nights on refresh and keeps user rows", () => {
    const user: Show = {
      id: "user-1",
      comedianId: "andrew-schulz",
      title: "Andrew Schulz",
      venue: "Local Club",
      city: "Austin",
      date: "2026-12-01",
      source: "user",
    };
    const helium: Show = {
      id: "as-2026-10-23-indianapolis",
      comedianId: "andrew-schulz",
      title: "Andrew Schulz",
      venue: "Helium Comedy Club",
      city: "Indianapolis",
      date: "2026-10-23",
      source: "listed",
    };
    const tmOnly: Show = {
      id: "lookup-houston",
      comedianId: "andrew-schulz",
      title: "Andrew Schulz",
      venue: "Houston Improv",
      city: "Houston",
      date: "2026-09-18",
      source: "lookup",
    };
    const next = applyRefreshedShows([user], "andrew-schulz", [helium, tmOnly]);
    assert.equal(next.some((show) => show.id === "user-1"), true);
    assert.equal(next.some((show) => show.city === "Indianapolis"), true);
    assert.equal(next.some((show) => show.city === "Houston"), true);
  });

  it("keeps listed seed nights when refresh finds nothing", () => {
    const helium: Show = {
      id: "as-2026-10-23-indianapolis",
      comedianId: "andrew-schulz",
      title: "Andrew Schulz",
      venue: "Helium Comedy Club",
      city: "Indianapolis",
      date: "2026-10-23",
      source: "listed",
    };
    const staleLookup: Show = {
      id: "lookup-old",
      comedianId: "andrew-schulz",
      title: "Andrew Schulz",
      venue: "Old Room",
      city: "Miami",
      date: "2026-10-01",
      source: "lookup",
    };
    const next = applyRefreshedShows([helium, staleLookup], "andrew-schulz", []);
    assert.equal(next.some((show) => show.city === "Indianapolis"), true);
    assert.equal(next.some((show) => show.id === "lookup-old"), false);
  });
});

describe("external lookup URL allowlist", () => {
  const query = { comedianId: "test-comic", name: "Test Comic" };
  const today = "2026-12-10";
  const futureDate = "2026-12-15";

  const urlCases = [
    { url: "javascript:/*inert-marker*/void(0)", expected: undefined },
    { url: "JaVaScRiPt:void(0)", expected: undefined },
    { url: "  javascript:void(0)", expected: undefined },
    { url: "data:text/plain,inert-marker", expected: undefined },
    { url: "vbscript:msgbox(1)", expected: undefined },
    { url: "http://tickets.example.com/show", expected: "http://tickets.example.com/show" },
    { url: "https://tickets.example.com/show", expected: "https://tickets.example.com/show" },
  ];

  it("enforces http/https allowlist in tmEventToShow", () => {
    for (const { url, expected } of urlCases) {
      const show = tmEventToShow(
        query,
        {
          name: "Test Comic Live",
          url,
          dates: {
            start: { localDate: futureDate, localTime: "20:00:00" },
            status: { code: "onsale" },
          },
          _embedded: {
            attractions: [{ name: "Test Comic" }],
            venues: [
              {
                name: "Test Comedy Club",
                city: { name: "Seattle" },
                state: { stateCode: "WA" },
                country: { countryCode: "US" },
              },
            ],
          },
        },
        today,
      );
      assert.ok(show, `expected show for ${url}`);
      assert.equal(show.ticketUrl, expected, `tmEventToShow url=${url}`);
    }
  });

  it("enforces http/https allowlist in seatgeekEventToShow", () => {
    for (const { url, expected } of urlCases) {
      const show = seatgeekEventToShow(
        query,
        {
          title: "Test Comic Live",
          url,
          datetime_local: `${futureDate}T20:00:00`,
          performers: [{ name: "Test Comic" }],
          venue: {
            name: "Test Comedy Club",
            city: "Seattle",
            state: "WA",
            country: "US",
          },
        },
        today,
      );
      assert.ok(show, `expected show for ${url}`);
      assert.equal(show.ticketUrl, expected, `seatgeekEventToShow url=${url}`);
    }
  });
});

describe("external lookup date boundaries", () => {
  const query = { comedianId: "test-comic", name: "Test Comic" };
  const today = "2026-12-10";

  function tmEvent(localDate: string) {
    return {
      name: "Test Comic Live",
      url: "https://tickets.example.com/show",
      dates: {
        start: { localDate, localTime: "20:00:00" },
        status: { code: "onsale" },
      },
      _embedded: {
        attractions: [{ name: "Test Comic" }],
        venues: [
          {
            name: "Test Comedy Club",
            city: { name: "Seattle" },
            state: { stateCode: "WA" },
            country: { countryCode: "US" },
          },
        ],
      },
    };
  }

  function sgEvent(localDate: string) {
    return {
      title: "Test Comic Live",
      url: "https://tickets.example.com/show",
      datetime_local: `${localDate}T20:00:00`,
      performers: [{ name: "Test Comic" }],
      venue: {
        name: "Test Comedy Club",
        city: "Seattle",
        state: "WA",
        country: "US",
      },
    };
  }

  it("drops past shows and keeps same-day and future shows in tmEventToShow", () => {
    assert.equal(tmEventToShow(query, tmEvent("2026-12-09"), today), null);

    const sameDay = tmEventToShow(query, tmEvent("2026-12-10"), today);
    assert.ok(sameDay);
    assert.equal(sameDay.date, "2026-12-10");

    const future = tmEventToShow(query, tmEvent("2026-12-11"), today);
    assert.ok(future);
    assert.equal(future.date, "2026-12-11");
  });

  it("drops past shows and keeps same-day and future shows in seatgeekEventToShow", () => {
    assert.equal(seatgeekEventToShow(query, sgEvent("2026-12-09"), today), null);

    const sameDay = seatgeekEventToShow(query, sgEvent("2026-12-10"), today);
    assert.ok(sameDay);
    assert.equal(sameDay.date, "2026-12-10");

    const future = seatgeekEventToShow(query, sgEvent("2026-12-11"), today);
    assert.ok(future);
    assert.equal(future.date, "2026-12-11");
  });
});
