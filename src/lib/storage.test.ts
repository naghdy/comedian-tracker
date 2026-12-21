import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { coordsForShow, findCity } from "./geo";
import {
  DELTA_KEY,
  LEGACY_KEYS,
  SAVED_SHOWS_KEY,
  advanceSeenShows,
  evictLegacyKeys,
  hydrateJeffSeed,
  hydrateSeedShows,
  isValidShow,
  load,
  newSeedShowIds,
  parseDeltaShows,
  parseState,
  persistDeltaShows,
  persistSavedShowIds,
  reconcileVisit,
  writeKey,
} from "./storage";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";
import type { Show, StoredState } from "../types";
import comedianShows from "../../data/shows.json";
import jeffArcuriShows from "../../data/jeff-arcuri-shows.json";
import chrisDeliaShows from "../../data/chris-delia-shows.json";
import moAmerShows from "../../data/mo-amer-shows.json";
import aaronChenShows from "../../data/aaron-chen-shows.json";
import jimmyOYangShows from "../../data/jimmy-o-yang-shows.json";
import zarnaGargShows from "../../data/zarna-garg-shows.json";
import andrewSantinoShows from "../../data/andrew-santino-shows.json";
import morganJayShows from "../../data/morgan-jay-shows.json";
import comedians from "../../data/comedians.json";

describe("hydrateJeffSeed", () => {
  it("adds Jeff and seed shows when the roster has an empty Jeff row", () => {
    const incoming: StoredState = {
      comedians: [
        {
          id: "jeff-arcuri",
          name: "Jeff Arcuri",
          color: "#fff",
        },
      ],
      shows: [],
    };
    const next = hydrateJeffSeed(incoming);
    const jeffShows = next.shows.filter((show) => show.comedianId === "jeff-arcuri");
    assert.equal(jeffShows.length, jeffArcuriShows.shows.length);
    assert.equal(
      next.comedians[0]?.tourUrl,
      "https://www.livenation.com/artist/K8vZ9179td0/jeff-arcuri-events",
    );
  });

  it("replaces stale listed Jeff nights and keeps user/lookup rows", () => {
    const incoming: StoredState = {
      comedians: [
        {
          id: "jeff-arcuri",
          name: "Jeff Arcuri",
          color: "#fff",
          tourUrl: "https://www.ticketmaster.com/jeff-arcuri-tickets/artist/2569710",
        },
      ],
      shows: [
        {
          id: "stale-denver",
          comedianId: "jeff-arcuri",
          title: "Jeff Arcuri: Fresh Cut",
          venue: "Comedy Works Downtown",
          city: "Denver",
          date: "2026-12-17",
          source: "listed",
        },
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
    };
    const next = hydrateJeffSeed(incoming);
    assert.equal(
      next.shows.some((show) => show.id === "stale-denver"),
      false,
    );
    assert.equal(
      next.shows.some((show) => show.id === "ja-2026-12-17-denver"),
      true,
    );
    assert.equal(
      next.shows.some((show) => show.id === "user-austin"),
      true,
    );
    assert.equal(
      next.shows.some((show) => show.city === "Brea"),
      true,
    );
    assert.equal(
      next.comedians[0]?.tourUrl,
      "https://www.livenation.com/artist/K8vZ9179td0/jeff-arcuri-events",
    );
  });
});

describe("jeff seed dates", () => {
  it("is the verified 2026-10-05 list", () => {
    const dates = jeffArcuriShows.shows.map((show) => `${show.date} ${show.city} ${show.venue}`);
    assert.equal(jeffArcuriShows.shows.length, 82);
    assert.equal(new Set(jeffArcuriShows.shows.map((show) => show.date)).size, 82);
    assert.equal(
      dates.some((row) => /oxnard|mississauga/i.test(row)),
      false,
    );
    assert.equal(
      jeffArcuriShows.shows.filter((show) => show.city === "Denver" && show.venue === "Comedy Works").length,
      3,
    );
    assert.equal(
      jeffArcuriShows.shows.filter((show) => show.city === "Stamford").length,
      3,
    );
    assert.equal(
      jeffArcuriShows.shows.filter((show) => show.date === "2027-06-06" && show.venue === "Beacon Theatre").length,
      1,
    );
    assert.equal(
      jeffArcuriShows.shows.every((show) => show.source === "listed"),
      true,
    );
    assert.equal(
      jeffArcuriShows.shows.some((show) => show.date.startsWith("2026-01")),
      false,
    );
    assert.equal(
      jeffArcuriShows.shows.filter((show) => show.city === "San Francisco").length,
      3,
    );
  });
});

describe("Andrew Schulz seed", () => {
  it("has 15 official Laylo nights including Columbus Funny Bone", () => {
    const schulz = comedianShows.shows.filter(
      (show) => show.comedianId === "andrew-schulz",
    );
    assert.equal(schulz.length, 15);
    assert.equal(schulz.filter((show) => show.city === "New Brunswick").length, 2);
    assert.equal(schulz.filter((show) => show.city === "Indianapolis").length, 2);
    assert.equal(schulz.filter((show) => show.city === "Columbus").length, 2);
    assert.equal(schulz.filter((show) => show.city === "Birmingham, AL").length, 1);
  });

  it("migrates a 4-date Schulz snapshot to the full 15-night Laylo calendar", () => {
    const incoming: StoredState = {
      comedians: [
        {
          id: "andrew-schulz",
          name: "Andrew Schulz",
          color: "#3b82d6",
          tourUrl: "https://theandrewschulz.com/",
        },
      ],
      shows: [
        {
          id: "as-2026-09-18-houston",
          comedianId: "andrew-schulz",
          title: "Andrew Schulz",
          venue: "Houston Improv",
          city: "Houston",
          date: "2026-09-18",
          source: "listed",
        },
        {
          id: "as-2026-09-19-houston",
          comedianId: "andrew-schulz",
          title: "Andrew Schulz",
          venue: "Houston Improv",
          city: "Houston",
          date: "2026-09-19",
          source: "listed",
        },
        {
          id: "as-2026-09-25-westnyack",
          comedianId: "andrew-schulz",
          title: "Andrew Schulz",
          venue: "Levity Live",
          city: "West Nyack",
          date: "2026-09-25",
          source: "listed",
        },
        {
          id: "as-2026-09-26-westnyack",
          comedianId: "andrew-schulz",
          title: "Andrew Schulz",
          venue: "Levity Live",
          city: "West Nyack",
          date: "2026-09-26",
          source: "listed",
        },
      ],
    };
    const next = hydrateJeffSeed(incoming);
    const schulz = next.shows.filter((show) => show.comedianId === "andrew-schulz");
    assert.equal(schulz.length, 15);
    assert.equal(
      schulz.some((show) => show.city === "Indianapolis"),
      true,
    );
    assert.equal(
      schulz.some((show) => show.city === "Columbus"),
      true,
    );
    assert.equal(
      next.comedians[0]?.tourUrl,
      "https://www.theandrewschulz.com/",
    );
  });
});

describe("Dave Chappelle seed", () => {
  const LN_ARTIST = "https://www.livenation.com/artist/K8vZ9171rcf/dave-chappelle-events";
  const karmageddon = [
    ["2026-10-20", "Nashville", "Bridgestone Arena"],
    ["2026-10-21", "Charlotte", "Spectrum Center"],
    ["2026-10-23", "Toronto", "Scotiabank Arena"],
    ["2026-10-24", "Louisville", "KFC Yum! Center"],
    ["2026-10-26", "Austin", "Moody Center ATX"],
    ["2026-10-28", "Houston", "Toyota Center"],
    ["2026-11-04", "Atlanta", "State Farm Arena"],
    ["2026-11-06", "New York", "Madison Square Garden"],
    ["2026-11-07", "New York", "Madison Square Garden"],
  ] as const;

  it("has the DC benefit, Fastball Mesa, and the 10-night Karmageddon arena run", () => {
    const chappelle = comedianShows.shows.filter(
      (show) => show.comedianId === "dave-chappelle",
    );
    assert.equal(chappelle.length, 12);
    assert.equal(new Set(chappelle.map((show) => show.date)).size, 12);
    assert.equal(
      chappelle.some(
        (show) =>
          show.date === "2026-09-25" &&
          show.city === "Washington" &&
          show.venue === "DAR Constitution Hall" &&
          show.title === "Dave Chappelle: Benefit for Duke Ellington School of the Arts" &&
          show.time === "19:30" &&
          show.ticketUrl ===
            "https://www.livenation.com/event/1AvfZ_3GkMzylrt/dave-chappelle-benefit-for-duke-ellington-school-of-the-arts",
      ),
      true,
    );
    assert.equal(
      chappelle.some(
        (show) =>
          show.date === "2026-10-18" &&
          show.city === "Mesa" &&
          show.venue === "Sloan Park" &&
          show.ticketUrl === "https://www.fastballcomedy.com/home",
      ),
      true,
    );
    for (const [date, city, venue] of karmageddon) {
      const row = chappelle.find((show) => show.date === date);
      assert.equal(row?.city, city);
      assert.equal(row?.venue, venue);
      assert.equal(row?.title, "Dave Chappelle: Karmageddon");
      assert.equal(row?.time, "19:30");
      assert.equal(row?.ticketUrl?.startsWith("https://www.livenation.com/event/"), true);
    }
    assert.equal(
      chappelle.find((show) => show.date === "2026-11-04")?.ticketUrl,
      "https://www.livenation.com/event/vvG1zZ_KQsfasA/dave-chappelle",
    );
    assert.equal(
      chappelle.find((show) => show.date === "2026-11-07")?.ticketUrl,
      "https://www.livenation.com/event/G5diZ_Ke-zg7I/new-york-comedy-festival-ln-present-dave-chappelle-karmageddon",
    );
    assert.equal(
      chappelle.some(
        (show) =>
          show.id === "dc-2026-10-27-austin" &&
          show.date === "2026-10-27" &&
          show.time === "19:30" &&
          show.city === "Austin" &&
          show.venue === "Moody Center ATX" &&
          show.title === "Dave Chappelle Karmageddon" &&
          show.ticketUrl ===
            "https://www.livenation.com/event/G5dIZ_3Ii5CH1/dave-chappelle-karmageddon",
      ),
      true,
    );
    assert.equal(
      chappelle.some((show) => show.date === "2026-09-10"),
      false,
    );
    const gervaisTimes = ["rg-2026-10-12-manchester", "rg-2026-10-13-manchester", "rg-2026-11-16-brighton", "rg-2026-11-17-brighton"];
    for (const id of gervaisTimes) {
      assert.equal(
        comedianShows.shows.find((show) => show.id === id)?.time,
        "19:30",
      );
    }
    const roster = comedians.comedians.find((item) => item.id === "dave-chappelle");
    assert.equal(roster?.tourUrl, LN_ARTIST);
  });

  it("migrates a v8 MSG+Fastball snapshot to Karmageddon nights", () => {
    const incoming: StoredState = {
      comedians: [
        {
          id: "dave-chappelle",
          name: "Dave Chappelle",
          color: "#2f9e5a",
          tourUrl: "https://www.ticketmaster.com/dave-chappelle-tickets/artist/803682",
        },
      ],
      shows: [
        {
          id: "dc-2026-09-10-nyc",
          comedianId: "dave-chappelle",
          title: "NYC Still Rising After 25 Years",
          venue: "Madison Square Garden",
          city: "New York",
          date: "2026-09-10",
          source: "listed",
        },
        {
          id: "dc-2026-10-18-mesa",
          comedianId: "dave-chappelle",
          title: "Fastball Comedy Festival",
          venue: "Sloan Park",
          city: "Mesa",
          date: "2026-10-18",
          source: "listed",
        },
        {
          id: "user-chappelle-club",
          comedianId: "dave-chappelle",
          title: "Dave Chappelle",
          venue: "Local Club",
          city: "Chicago",
          date: "2026-12-01",
          source: "user",
        },
      ],
    };
    const next = hydrateJeffSeed(incoming);
    const chappelle = next.shows.filter((show) => show.comedianId === "dave-chappelle");
    assert.equal(
      chappelle.some((show) => show.date === "2026-09-10"),
      false,
    );
    assert.equal(
      chappelle.some((show) => show.city === "Nashville"),
      true,
    );
    assert.equal(
      chappelle.some((show) => show.city === "Louisville"),
      true,
    );
    assert.equal(
      chappelle.some((show) => show.id === "user-chappelle-club"),
      true,
    );
    assert.equal(chappelle.filter((show) => show.source === "listed").length, 12);
    assert.equal(
      chappelle.some(
        (show) =>
          show.date === "2026-11-04" && show.venue === "State Farm Arena",
      ),
      true,
    );
    assert.equal(
      chappelle.some(
        (show) => show.date === "2026-09-25" && show.city === "Washington",
      ),
      true,
    );
    assert.equal(
      chappelle.some(
        (show) =>
          show.date === "2026-11-06" && show.venue === "Madison Square Garden",
      ),
      true,
    );
    assert.equal(
      chappelle.some(
        (show) =>
          show.date === "2026-11-07" && show.venue === "Madison Square Garden",
      ),
      true,
    );
    assert.equal(next.comedians[0]?.tourUrl, LN_ARTIST);
  });
});

describe("Chris D'Elia seed", () => {
  it("uses an apostrophe in the display name", () => {
    const row = comedians.comedians.find((item) => item.id === "chris-delia");
    assert.equal(row?.name, "Chris D'Elia");
    assert.equal(row?.tourUrl, "https://www.chrisdelia.com/");
  });

  it("has one listed night per official calendar day", () => {
    const dates = chrisDeliaShows.shows.map((show) => show.date);
    // 87 on 2026-11-30; Dolby Theatre 31 Dec removed 2026-12-07;
    // The Upstairs LA 27 Dec and Yuk Yuk's Niagara Falls 5-6 Mar added 2026-12-21.
    assert.equal(chrisDeliaShows.shows.length, 89);
    assert.equal(new Set(dates).size, 89);
    const uncasville = chrisDeliaShows.shows.filter((show) => show.city === "Uncasville");
    assert.deepEqual(
      uncasville.map((show) => `${show.date} ${show.time}`),
      ["2027-04-29 20:00", "2027-04-30 20:00", "2027-05-01 18:00"],
    );
    assert.equal(
      uncasville.every(
        (show) =>
          show.venue === "Comix Roadhouse" &&
          show.ticketUrl === "https://www.comixroadhouse.com/comics/chris-d-elia-050127",
      ),
      true,
    );
    const stockholm = chrisDeliaShows.shows.filter((show) => show.city === "Stockholm");
    assert.deepEqual(
      stockholm.map((show) => show.date),
      ["2026-10-26", "2026-10-27"],
    );
    assert.equal(
      stockholm.every((show) => show.venue === "Sodra Teatern"),
      true,
    );
    assert.equal(
      stockholm.find((show) => show.date === "2026-10-27")?.ticketUrl,
      "https://secure.tickster.com/en/l0bc1wwkv6t5bd0/selectevent",
    );
    assert.equal(
      chrisDeliaShows.shows.every((show) => show.source === "listed"),
      true,
    );
    assert.equal(
      chrisDeliaShows.shows.some((show) => show.city === "Alpharetta"),
      true,
    );
    assert.equal(
      chrisDeliaShows.shows.some((show) => show.city === "Hamburg"),
      true,
    );
    assert.equal(
      chrisDeliaShows.shows.filter((show) => show.city === "Addison").length,
      3,
    );
    assert.equal(
      chrisDeliaShows.shows.every((show) =>
        Boolean(show.ticketUrl && show.ticketUrl !== "https://www.chrisdelia.com/"),
      ),
      true,
    );
    assert.equal(
      chrisDeliaShows.shows.some((show) => /sample/i.test(show.title)),
      false,
    );
  });

  it("adds Chris and seed nights when the roster does not have him", () => {
    const incoming: StoredState = {
      comedians: [
        {
          id: "jeff-arcuri",
          name: "Jeff Arcuri",
          color: "#fff",
        },
      ],
      shows: [],
    };
    const next = hydrateJeffSeed(incoming);
    const chris = next.comedians.find((item) => item.id === "chris-delia");
    const chrisShows = next.shows.filter((show) => show.comedianId === "chris-delia");
    assert.equal(chris?.name, "Chris D'Elia");
    assert.equal(chrisShows.length, chrisDeliaShows.shows.length);
  });
});

describe("2026-10-05 city pins", () => {
  it("resolves every new night to an existing city pin", () => {
    assert.equal(findCity("Stamford")?.lat, 41.0534);
    assert.equal(findCity("Stamford")?.lng, -73.5387);
    assert.equal(findCity("stamford, ct")?.city, "Stamford");
    assert.equal(findCity("Uncasville")?.lat, 41.4343);
    assert.equal(findCity("Uncasville")?.lng, -72.1101);
    assert.equal(findCity("uncasville, ct")?.city, "Uncasville");
    assert.equal(findCity("mohegan sun")?.city, "Uncasville");

    const added = [
      ...jeffArcuriShows.shows.filter((show) =>
        [
          "2026-10-15",
          "2026-10-16",
          "2026-10-17",
          "2026-11-12",
          "2026-11-13",
          "2026-11-14",
          "2026-12-17",
          "2026-12-18",
          "2026-12-19",
          "2027-01-27",
          "2027-01-28",
          "2027-01-31",
          "2027-02-03",
          "2027-02-04",
          "2027-02-23",
          "2027-02-24",
          "2027-03-04",
          "2027-03-11",
          "2027-03-13",
          "2027-03-17",
          "2027-03-18",
          "2027-03-19",
          "2027-03-20",
          "2027-04-09",
          "2027-04-10",
          "2027-04-11",
          "2027-04-21",
          "2027-04-22",
          "2027-04-23",
          "2027-04-25",
          "2027-05-15",
          "2027-06-06",
        ].includes(show.date),
      ),
      ...chrisDeliaShows.shows.filter((show) => show.city === "Uncasville"),
      ...comedianShows.shows.filter((show) => show.id === "dc-2026-10-27-austin"),
    ];
    assert.equal(added.length, 36);
    for (const show of added) {
      const pin = findCity(show.city);
      assert.ok(pin, `${show.id} ${show.city}`);
      assert.equal(typeof pin?.lat, "number");
      assert.equal(typeof pin?.lng, "number");
    }
    assert.equal(findCity("Portland")?.lat, 45.5152);
    assert.equal(
      jeffArcuriShows.shows.find((show) => show.date === "2027-01-27")?.city,
      "Portland",
    );
  });
});


describe("2026-11-12 refresh", () => {
  it("adds 16 Gervais 2027 nights and 18 D'Elia nights, all pinned", () => {
    const gervaisUk = comedianShows.shows.filter(
      (show) => show.comedianId === "ricky-gervais" && show.country === "UK",
    );
    const gervais2027 = gervaisUk.filter((show) => show.date.startsWith("2027-"));
    // 16 from this refresh; 9 more UK nights (Manchester 10 May, Palladium, Wembley) added 2026-11-30;
    // 4 more (Manchester 11 May, Palladium 21-23 Oct) added 2026-12-07.
    assert.equal(gervais2027.length, 29);
    assert.equal(gervaisUk.length, 51);
    const newDelia = chrisDeliaShows.shows.filter((show) =>
      ["St. Louis", "Hollywood", "Timonium", "Calgary", "San Antonio", "Bloomington, MN", "Oklahoma City"].includes(show.city),
    );
    // Dolby Theatre, Hollywood 31 Dec was removed 2026-12-07.
    assert.equal(newDelia.length, 17);
    for (const show of [...gervais2027, ...newDelia]) {
      assert.ok(findCity(show.city), `no pin for ${show.id} (${show.city})`);
    }
    assert.equal(findCity("York, England")?.city, "York, England");
    assert.equal(findCity("New York")?.city, "New York");
    assert.equal(
      chrisDeliaShows.shows.find((show) => show.id === "cd-2026-11-28-san-diego")?.venue,
      "The Legacy Performance Institute",
    );
  });
});

describe("2026-11-13 Mo Amer", () => {
  it("adds Mo Amer to the roster with 18 listed nights, one per date, all pinned", () => {
    const roster = comedians.comedians.map((comedian) => comedian.id);
    assert.ok(roster.includes("mo-amer"));
    // 18 at seeding; Irvine and Pittsburgh Improv (6 nights) added 2026-11-30; Raleigh (3) 2026-12-07;
    // Toronto RIS 25 Dec added 2026-12-14 (Austin moved to 1-3 Jan the same day).
    assert.equal(moAmerShows.shows.length, 28);
    assert.equal(new Set(moAmerShows.shows.map((show) => show.date)).size, 28);
    for (const show of moAmerShows.shows) {
      assert.equal(show.comedianId, "mo-amer");
      assert.equal(show.source, "listed");
      assert.match(show.id, /^ma-\d{4}-\d{2}-\d{2}-[a-z-]+$/);
      assert.ok(findCity(show.city), `no pin for ${show.id} (${show.city})`);
    }
    assert.equal(findCity("San Jose")?.city, "San Jose");
    assert.equal(findCity("Honolulu")?.city, "Honolulu");
    assert.equal(moAmerShows.shows[0]?.date, "2026-11-13");
    assert.equal(moAmerShows.shows.at(-1)?.date, "2027-04-24");
  });

  it("adds Mo Amer and his nights to a stored roster that lacks him", () => {
    const next = hydrateSeedShows({ comedians: [], shows: [] });
    assert.ok(next.comedians.some((comedian) => comedian.id === "mo-amer"));
    assert.equal(
      next.shows.filter((show) => show.comedianId === "mo-amer").length,
      28,
    );
  });
});

describe("2026-11-13 Aaron Chen and Jimmy O. Yang", () => {
  const cases = [
    { id: "aaron-chen", prefix: "ac", file: aaronChenShows, count: 25, first: "2026-11-26", last: "2027-04-17" },
    { id: "jimmy-o-yang", prefix: "jy", file: jimmyOYangShows, count: 41, first: "2027-01-15", last: "2027-05-30" },
  ];

  it("adds both to the roster, Aaron Chen first", () => {
    const roster = comedians.comedians.map((comedian) => comedian.id);
    assert.equal(roster.indexOf("jimmy-o-yang"), roster.indexOf("aaron-chen") + 1);
  });

  for (const c of cases) {
    it(`${c.id}: ${c.count} listed nights, one per date, all pinned`, () => {
      assert.equal(c.file.shows.length, c.count);
      assert.equal(new Set(c.file.shows.map((show) => show.date)).size, c.count);
      assert.equal(c.file.shows[0]?.date, c.first);
      assert.equal(c.file.shows.at(-1)?.date, c.last);
      for (const show of c.file.shows) {
        assert.equal(show.comedianId, c.id);
        assert.equal(show.source, "listed");
        assert.match(show.id, new RegExp(`^${c.prefix}-\\d{4}-\\d{2}-\\d{2}-[a-z-]+$`));
        assert.ok(coordsForShow(show), `no pin for ${show.id} (${show.city})`);
      }
    });

    it(`${c.id}: hydration adds the nights to a stored roster that lacks them`, () => {
      const next = hydrateSeedShows({ comedians: [], shows: [] });
      assert.ok(next.comedians.some((comedian) => comedian.id === c.id));
      assert.equal(next.shows.filter((show) => show.comedianId === c.id).length, c.count);
    });
  }

  it("pins Aaron Chen's Newcastle night in Australia, not Newcastle upon Tyne", () => {
    const newcastle = aaronChenShows.shows.find((show) => show.id === "ac-2026-11-26-newcastle");
    assert.ok(newcastle);
    assert.ok((coordsForShow(newcastle)?.lat ?? 0) < 0);
    assert.equal(findCity("Newcastle")?.city, "Newcastle upon Tyne");
  });

  it("seeds Thirroul on 27 Nov, as the venue and Live Nation list it", () => {
    assert.ok(aaronChenShows.shows.some((show) => show.id === "ac-2026-11-27-thirroul"));
    assert.equal(aaronChenShows.shows.some((show) => show.date === "2026-11-28"), false);
  });
});

describe("2026-11-16 Zarna Garg", () => {
  it("adds Zarna Garg to the roster after Jimmy O. Yang", () => {
    const roster = comedians.comedians.map((comedian) => comedian.id);
    assert.equal(roster.indexOf("zarna-garg"), roster.indexOf("jimmy-o-yang") + 1);
  });

  it("seeds 47 listed nights, one per date, all pinned", () => {
    // 30 at seeding and 2026-11-19; 17 more (Tucson 6 Mar to Stamford 17 Jul) added 2026-12-14.
    assert.equal(zarnaGargShows.shows.length, 47);
    assert.equal(new Set(zarnaGargShows.shows.map((show) => show.date)).size, 47);
    assert.equal(zarnaGargShows.shows[0]?.date, "2026-11-21");
    assert.equal(zarnaGargShows.shows.at(-1)?.date, "2027-07-17");
    for (const show of zarnaGargShows.shows) {
      assert.equal(show.comedianId, "zarna-garg");
      assert.equal(show.source, "listed");
      assert.match(show.id, /^zg-\d{4}-\d{2}-\d{2}-[a-z-]+$/);
      assert.match(show.time ?? "", /^\d{2}:\d{2}$/);
      assert.ok(coordsForShow(show), `no pin for ${show.id} (${show.city})`);
    }
  });

  it("hydration adds her nights to a stored roster that lacks them", () => {
    const next = hydrateSeedShows({ comedians: [], shows: [] });
    assert.ok(next.comedians.some((comedian) => comedian.id === "zarna-garg"));
    assert.equal(next.shows.filter((show) => show.comedianId === "zarna-garg").length, 47);
  });

  it("pins Portland, ME in Maine and Montréal under its accented spelling", () => {
    const portland = zarnaGargShows.shows.find((show) => show.id === "zg-2027-01-23-portland");
    assert.ok(portland);
    assert.equal(coordsForShow(portland)?.lat, 43.6591);
    assert.equal(findCity("Montréal")?.city, "Montreal");
  });
});

describe("2026-11-16 map pins with a region", () => {
  it("pins England, Birmingham AL and Portland ME nights in the right place", () => {
    const at = (id: string) => {
      const show = SEED_SHOWS.find((s) => s.id === id);
      assert.ok(show, id);
      return coordsForShow(show);
    };
    assert.deepEqual(at("rg-2026-12-03-sheffield"), { lat: 53.3811, lng: -1.4701 });
    assert.deepEqual(at("cd-2026-10-20-manchester"), { lat: 53.4808, lng: -2.2426 });
    assert.deepEqual(at("ja-2027-05-14-portland-me"), { lat: 43.6591, lng: -70.2568 });
    assert.deepEqual(at("cd-2026-09-24-birmingham-al"), { lat: 33.5186, lng: -86.8104 });
    assert.equal(at("ac-2026-11-26-newcastle")?.lat, findCity("Newcastle, NSW")?.lat);
  });

  it("never pins a seed night in Los Angeles unless it is a Los Angeles night", () => {
    const la = findCity("Los Angeles");
    for (const show of SEED_SHOWS) {
      const pin = coordsForShow(show);
      if (pin?.lat === la?.lat && pin?.lng === la?.lng) {
        assert.equal(findCity(show.city)?.city, "Los Angeles", `${show.id} (${show.city}, ${show.region}) pinned in LA`);
      }
    }
  });

  it("matches short aliases only as whole words", () => {
    assert.equal(findCity("Sheffield, England")?.city, "Sheffield");
    assert.equal(findCity("Oxford, England")?.city, "Oxford");
    assert.equal(findCity("Washington DC area")?.city, "Washington");
  });
});

describe("2026-11-17 weekly refresh", () => {
  const gervais = comedianShows.shows.filter((show) => show.comedianId === "ricky-gervais");
  const at = (id: string) => {
    const show = SEED_SHOWS.find((s) => s.id === id);
    assert.ok(show, id);
    return show;
  };

  it("adds 3 European Gervais nights", () => {
    const europe = ["rg-2027-04-30-paris", "rg-2027-07-02-amsterdam", "rg-2027-08-28-stockholm"].map(at);
    assert.deepEqual(
      europe.map((show) => [show.id, show.venue, show.date]),
      [
        ["rg-2027-04-30-paris", "Accor Arena", "2027-04-30"],
        ["rg-2027-07-02-amsterdam", "AFAS Live", "2027-07-02"],
        ["rg-2027-08-28-stockholm", "Avicii Arena", "2027-08-28"],
      ],
    );
    for (const show of europe) {
      assert.equal(show.source, "listed");
      assert.ok(show.ticketUrl?.startsWith("https://"), show.id);
    }
  });

  it("keeps Gervais rows in date order", () => {
    const dates = gervais.map((show) => show.date);
    assert.deepEqual(dates, [...dates].sort());
  });

  it("pins the new nights to the right cities", () => {
    assert.deepEqual(coordsForShow(at("rg-2027-04-30-paris")), { lat: 48.8566, lng: 2.3522 });
    assert.deepEqual(coordsForShow(at("rg-2027-07-02-amsterdam")), { lat: 52.3676, lng: 4.9041 });
    assert.deepEqual(coordsForShow(at("rg-2027-08-28-stockholm")), { lat: 59.3293, lng: 18.0686 });
    assert.equal(findCity("Amsterdam, Netherlands")?.city, "Amsterdam");
  });

  it("points Aaron Chen's Brisbane nights at the QPAC encore page", () => {
    for (const id of ["ac-2026-12-10-brisbane", "ac-2026-12-11-brisbane"]) {
      assert.equal(
        aaronChenShows.shows.find((show) => show.id === id)?.ticketUrl,
        "https://www.qpac.com.au/whats-on/2026/aaron-chen-encore/",
      );
    }
  });

  it("ships the new nights in the bundled seed", () => {
    for (const id of ["rg-2027-04-30-paris", "rg-2027-07-02-amsterdam", "rg-2027-08-28-stockholm"]) {
      assert.equal(at(id).comedianId, "ricky-gervais");
    }
  });
});

describe("2026-11-17 Bobby Lee, Andrew Santino and Theo Von", () => {
  it("adds all three to the end of the roster in that order", () => {
    const roster = comedians.comedians.map((comedian) => comedian.id);
    // Morgan Jay joined after them on 2026-12-05.
    assert.deepEqual(roster.slice(-4, -1), ["bobby-lee", "andrew-santino", "theo-von"]);
  });

  it("seeds 15 listed Santino nights, one per date, all pinned", () => {
    // 15 club nights at seeding; 8 Stepdads co-headline nights added 2026-12-07;
    // Columbus 12-13 Mar and Denver 18-21 Mar removed 2026-12-14;
    // Milwaukee 5-6 Feb removed 2026-12-21.
    assert.equal(andrewSantinoShows.shows.length, 15);
    assert.equal(new Set(andrewSantinoShows.shows.map((show) => show.date)).size, 15);
    assert.equal(andrewSantinoShows.shows[0]?.date, "2027-02-19");
    assert.equal(andrewSantinoShows.shows.at(-1)?.date, "2027-06-19");
    const dates = andrewSantinoShows.shows.map((show) => show.date);
    assert.deepEqual(dates, [...dates].sort());
    for (const show of andrewSantinoShows.shows) {
      assert.equal(show.comedianId, "andrew-santino");
      assert.equal(show.source, "listed");
      assert.match(show.id, /^sa-\d{4}-\d{2}-\d{2}-[a-z-]+$/);
      assert.ok(show.ticketUrl?.startsWith("https://"), show.id);
      assert.ok(coordsForShow(show), `no pin for ${show.id} (${show.city})`);
    }
  });

  it("leaves time off only where no venue printed one", () => {
    const untimed = andrewSantinoShows.shows
      .filter((show) => !(show as { time?: string }).time)
      .map((show) => show.id);
    // Madison 5-6 Mar got its 19:00 early show on 2026-11-23 (venue's etix page).
    // Of the Stepdads nights added 2026-12-07, Sugar Land had a published time;
    // Washington, Grand Prairie and Denver times added 2026-12-21.
    assert.deepEqual(untimed, [
      "sa-2027-04-02-boston",
      "sa-2027-06-04-atlanta",
      "sa-2027-06-18-bend",
      "sa-2027-06-19-seattle",
    ]);
  });

  it("pins Milwaukee and West Palm Beach", () => {
    assert.equal(findCity("Milwaukee, WI")?.city, "Milwaukee");
    assert.equal(findCity("Palm Beach")?.city, "West Palm Beach");
  });

  it("hydration adds all three, with no invented nights for Bobby Lee or Theo Von", () => {
    const next = hydrateSeedShows({ comedians: [], shows: [] });
    for (const id of ["bobby-lee", "andrew-santino", "theo-von"]) {
      assert.ok(next.comedians.some((comedian) => comedian.id === id), id);
    }
    assert.equal(next.shows.filter((show) => show.comedianId === "andrew-santino").length, 15);
    assert.equal(SEED_SHOWS.some((show) => show.comedianId === "bobby-lee"), false);
    assert.equal(SEED_SHOWS.some((show) => show.comedianId === "theo-von"), false);
  });
});

describe("2026-11-19 weekly refresh", () => {
  const at = (id: string) => {
    const show = SEED_SHOWS.find((s) => s.id === id);
    assert.ok(show, id);
    return show;
  };
  const timeOf = (id: string) => (at(id) as { time?: string }).time ?? null;

  it("adds 10 Gervais 2027 nights, 51 in all, in date order", () => {
    const gervais = comedianShows.shows.filter((show) => show.comedianId === "ricky-gervais");
    // 51 on 2026-11-19; 11 more added 2026-11-30; 4 more UK nights 2026-12-07.
    assert.equal(gervais.length, 66);
    assert.equal(gervais.filter((show) => show.country === "UK").length, 51);
    const added = [
      ["rg-2027-01-23-antwerp", "Lotto Arena", "Belgium", "19:30"],
      ["rg-2027-02-27-badalona", "Olímpic Arena Badalona", "Spain", "19:30"],
      ["rg-2027-03-19-lisbon", "MEO Arena", "Portugal", "19:30"],
      ["rg-2027-04-09-new-york", "Radio City Music Hall", "US", "19:30"],
      ["rg-2027-04-10-new-york", "Radio City Music Hall", "US", "19:30"],
      ["rg-2027-04-12-chicago", "United Center", "US", "19:30"],
      ["rg-2027-04-24-vienna", "Wiener Stadthalle - Halle D", "Austria", "19:30"],
      ["rg-2027-06-19-zagreb", "Arena Zagreb", "Croatia", "19:30"],
      ["rg-2027-07-17-zurich", "Hallenstadion", "Switzerland", "19:30"],
      ["rg-2027-08-14-toronto", "Scotiabank Arena", "Canada", "19:30"],
    ] as const;
    for (const [id, venue, country, time] of added) {
      const show = at(id);
      assert.equal(show.comedianId, "ricky-gervais");
      assert.equal(show.venue, venue);
      assert.equal(show.country, country);
      assert.equal(timeOf(id), time);
      assert.equal(show.source, "listed");
      assert.ok(show.ticketUrl?.startsWith("https://"), id);
    }
    assert.equal(timeOf("rg-2027-07-02-amsterdam"), "19:30");
    const dates = gervais.map((show) => show.date);
    assert.deepEqual(dates, [...dates].sort());
  });

  it("pins every new night, including the six new cities", () => {
    for (const id of [
      "rg-2027-01-23-antwerp",
      "rg-2027-02-27-badalona",
      "rg-2027-03-19-lisbon",
      "rg-2027-04-09-new-york",
      "rg-2027-04-12-chicago",
      "rg-2027-04-24-vienna",
      "rg-2027-06-19-zagreb",
      "rg-2027-07-17-zurich",
      "rg-2027-08-14-toronto",
      "cd-2027-05-21-new-cumberland",
      "zg-2027-02-19-chicago",
      "zg-2027-05-06-nashville",
    ]) {
      assert.ok(coordsForShow(at(id)), `no pin for ${id}`);
    }
    assert.deepEqual(coordsForShow(at("rg-2027-07-17-zurich")), { lat: 47.3769, lng: 8.5417 });
    assert.equal(findCity("Zürich")?.city, "Zurich");
    assert.equal(findCity("Lisboa")?.city, "Lisbon");
    assert.equal(findCity("Antwerpen")?.city, "Antwerp");
    assert.equal(findCity("Wien")?.city, "Vienna");
  });

  it("adds D'Elia's New Cumberland run, with the venue's times from 2026-11-23", () => {
    const rows = chrisDeliaShows.shows.filter((show) => show.city === "New Cumberland");
    assert.deepEqual(
      rows.map((show) => [show.date, (show as { time?: string }).time ?? null]),
      [
        ["2027-05-21", "19:00"],
        ["2027-05-22", "18:00"],
        ["2027-05-23", "17:00"],
      ],
    );
    assert.ok(rows.every((show) => show.venue === "HBG Comedy Zone" && show.region === "PA"));
  });

  it("adds Zarna Garg's Chicago and Nashville nights and moves Portland to 19:00", () => {
    for (const id of ["zg-2027-02-19-chicago", "zg-2027-05-06-nashville", "zg-2027-05-07-nashville", "zg-2027-05-08-nashville"]) {
      assert.equal(timeOf(id), "19:00");
    }
    assert.equal(at("zg-2027-02-19-chicago").venue, "The Vic Theatre");
    assert.equal(timeOf("zg-2027-01-23-portland"), "19:00");
  });

  it("fills in start times from the venue pages", () => {
    assert.equal(timeOf("ma-2026-12-12-honolulu"), "18:30");
    assert.ok(at("ma-2026-12-12-honolulu").ticketUrl?.includes("/14301374"));
    // Santino's Columbus 12-13 Mar (19:00, 18:30) was removed 2026-12-14.
    assert.equal(timeOf("sa-2027-03-05-madison"), "19:00");
    // Schulz's Raleigh nights moved to 8–9 Jan 2027 (2026-11-30).
    assert.equal(timeOf("as-2027-01-08-raleigh"), "19:00");
    assert.equal(timeOf("as-2027-01-09-raleigh"), "19:00");
    assert.equal(timeOf("as-2026-12-11-columbus"), "19:00");
    assert.equal(timeOf("as-2026-12-12-columbus"), "18:30");
  });
});

describe("2026-11-23 weekly refresh", () => {
  it("adds Jimmy O. Yang's second Medford night", () => {
    const row = jimmyOYangShows.shows.find((show) => show.id === "jy-2027-04-03-medford");
    assert.equal(row?.venue, "Chevalier Theatre");
    assert.equal((row as { time?: string } | undefined)?.time, "19:00");
    assert.ok(findCity("Medford"));
  });
});

describe("2026-11-30 weekly refresh", () => {
  const all = [
    ...comedianShows.shows,
    ...moAmerShows.shows,
    ...jeffArcuriShows.shows,
    ...chrisDeliaShows.shows,
    ...aaronChenShows.shows,
    ...jimmyOYangShows.shows,
  ];
  const at = (id: string) => {
    const show = all.find((row) => row.id === id);
    assert.ok(show, `missing ${id}`);
    return show;
  };
  const timeOf = (id: string) => (at(id) as { time?: string }).time ?? null;

  it("adds 11 Gervais nights, including Budapest with its own pin", () => {
    for (const id of [
      "rg-2027-03-11-budapest",
      "rg-2027-05-10-manchester",
      "rg-2027-10-07-london",
      "rg-2027-10-16-london",
      "rg-2027-11-19-london",
      "rg-2027-12-03-amsterdam",
    ]) {
      assert.equal(timeOf(id), "19:30");
      assert.ok(coordsForShow(at(id)), `no pin for ${id}`);
    }
    assert.equal(at("rg-2027-11-19-london").venue, "OVO Arena Wembley");
    assert.equal(findCity("Budapest")?.city, "Budapest");
  });

  it("moves Schulz's Raleigh nights to January and adds Gagnon's", () => {
    assert.ok(!all.some((show) => show.id === "as-2026-12-04-raleigh"));
    assert.equal(at("as-2027-01-08-raleigh").venue, "Goodnights Comedy Club");
    assert.equal(timeOf("mg-2026-12-05-raleigh"), "19:00");
  });

  it("adds Mo Amer at the Irvine and Pittsburgh Improvs", () => {
    assert.equal(timeOf("ma-2027-04-01-irvine"), "20:00");
    assert.equal(timeOf("ma-2027-04-24-homestead"), "18:30");
    assert.equal(at("ma-2027-04-23-homestead").venue, "Pittsburgh Improv");
    assert.equal(findCity("Pittsburgh, PA")?.city, "Homestead");
  });

  it("fills in start times", () => {
    assert.equal(timeOf("ja-2027-01-23-san-francisco"), "18:00");
    assert.equal(timeOf("ja-2027-03-07-madison"), "17:00");
    assert.equal(timeOf("ja-2027-01-31-victoria"), null);
    assert.equal(timeOf("cd-2026-12-17-indianapolis"), "19:30");
    assert.equal(timeOf("ac-2027-04-16-calgary"), "20:00");
    assert.equal(timeOf("jy-2027-01-16-tampa"), "18:30");
    const upcoming = jeffArcuriShows.shows.filter((show) => show.date >= "2026-11-30");
    assert.ok(!upcoming.some((show) => show.ticketUrl.includes("K8vZ9179td0")));
  });
});

describe("2026-12-05 Morgan Jay", () => {
  it("adds Morgan Jay to the end of the roster", () => {
    const roster = comedians.comedians.map((comedian) => comedian.id);
    assert.equal(roster.at(-1), "morgan-jay");
  });

  it("seeds 47 listed nights, one per date, all timed and pinned", () => {
    assert.equal(morganJayShows.shows.length, 47);
    assert.equal(new Set(morganJayShows.shows.map((show) => show.date)).size, 47);
    assert.equal(morganJayShows.shows[0]?.date, "2027-01-15");
    assert.equal(morganJayShows.shows.at(-1)?.date, "2027-06-10");
    const dates = morganJayShows.shows.map((show) => show.date);
    assert.deepEqual(dates, [...dates].sort());
    for (const show of morganJayShows.shows) {
      assert.equal(show.comedianId, "morgan-jay");
      assert.equal(show.source, "listed");
      assert.match(show.id, /^mj-\d{4}-\d{2}-\d{2}-[a-z-]+$/);
      assert.match(show.time, /^\d{2}:\d{2}$/, show.id);
      assert.ok(show.ticketUrl.startsWith("https://link.seated.com/"), show.id);
      assert.ok(coordsForShow(show), `no pin for ${show.id} (${show.city})`);
    }
  });

  it("keeps the earliest show on two-show nights and local Alberta times", () => {
    const timeOf = (id: string) => morganJayShows.shows.find((show) => show.id === id)?.time;
    assert.equal(timeOf("mj-2027-01-17-calgary"), "19:00");
    assert.equal(timeOf("mj-2027-01-16-edmonton"), "18:00");
    assert.equal(timeOf("mj-2027-02-12-washington"), "19:00");
    assert.equal(timeOf("mj-2027-04-25-cologne"), "16:00");
    assert.equal(timeOf("mj-2027-05-22-paris"), "17:00");
  });

  it("pins the new cities to the right places", () => {
    const birmingham = morganJayShows.shows.find((show) => show.id === "mj-2027-04-01-birmingham");
    assert.ok(birmingham);
    assert.ok((coordsForShow(birmingham)?.lat ?? 0) > 50, "UK Birmingham, not Alabama");
    assert.equal(findCity("Reykjavík")?.city, "Reykjavik");
    assert.equal(findCity("Kraków")?.city, "Krakow");
    assert.equal(findCity("Esch-sur-Alzette")?.city, "Esch-sur-Alzette");
  });

  it("hydration adds Morgan Jay and the 47 nights", () => {
    const next = hydrateSeedShows({ comedians: [], shows: [] });
    assert.ok(next.comedians.some((comedian) => comedian.id === "morgan-jay"));
    assert.equal(next.shows.filter((show) => show.comedianId === "morgan-jay").length, 47);
  });
});

describe("2026-12-07 weekly refresh", () => {
  const all = [
    ...comedianShows.shows,
    ...chrisDeliaShows.shows,
    ...moAmerShows.shows,
    ...aaronChenShows.shows,
    ...andrewSantinoShows.shows,
  ];
  const at = (id: string) => all.find((show) => show.id === id) as
    | ({ time?: string; notes?: string; title: string; city: string } & Record<string, unknown>)
    | undefined;

  it("adds 4 Gervais nights at 19:30", () => {
    for (const id of [
      "rg-2027-05-11-manchester",
      "rg-2027-10-21-london",
      "rg-2027-10-22-london",
      "rg-2027-10-23-london",
    ]) {
      assert.equal(at(id)?.time, "19:30", id);
    }
    const gervais = comedianShows.shows.filter((show) => show.comedianId === "ricky-gervais");
    const dates = gervais.map((show) => show.date);
    assert.deepEqual(dates, [...dates].sort());
  });

  it("adds Mo Amer in Raleigh and keeps Pittsburgh", () => {
    assert.equal(at("ma-2027-03-25-raleigh")?.time, "19:30");
    assert.equal(at("ma-2027-03-26-raleigh")?.time, "19:00");
    assert.equal(at("ma-2027-03-27-raleigh")?.time, "19:00");
    assert.ok(at("ma-2027-04-23-homestead"));
    assert.equal(moAmerShows.shows.some((show) => show.city === "Albuquerque"), false);
  });

  it("removes D'Elia's Dolby Theatre night and times Aaron Chen's Brisbane 11 Dec", () => {
    assert.equal(at("cd-2026-12-31-hollywood"), undefined);
    assert.equal(at("ac-2026-12-11-brisbane")?.time, "19:00");
  });

  it("adds 8 Stepdads nights co-headlined with Adam Ray, all pinned", () => {
    const stepdads = andrewSantinoShows.shows.filter((show) => show.title === "Stepdads with Adam Ray");
    assert.equal(stepdads.length, 8);
    for (const show of stepdads) {
      assert.match((show as { notes?: string }).notes ?? "", /Adam Ray/);
      assert.ok(coordsForShow(show), `no pin for ${show.id} (${show.city})`);
    }
    assert.equal(at("sa-2027-05-22-sugar-land")?.time, "20:00");
    assert.equal(findCity("Grand Prairie, TX")?.city, "Grand Prairie");
    assert.equal(findCity("Bend, OR")?.city, "Bend");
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
      comedians: comedians.comedians,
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
      comedians: comedians.comedians,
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
      comedians: comedians.comedians,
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
      comedians: comedians.comedians,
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

  it("persists savedShowIds to a dedicated delta key and removes it when empty", () => {
    withMockStorage((storage) => {
      assert.equal(persistSavedShowIds(["ja-2026-12-17-denver", "ja-2026-12-17-denver"]), true);
      assert.deepEqual(storage.keys(), [SAVED_SHOWS_KEY]);
      const loaded = load();
      assert.deepEqual(loaded.savedShowIds, ["ja-2026-12-17-denver"]);

      assert.equal(persistSavedShowIds([]), true);
      assert.equal(storage.getItem(SAVED_SHOWS_KEY), null);
      assert.deepEqual(storage.keys(), []);
    });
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

    const parsedDelta = parseDeltaShows(
      JSON.stringify([
        { ...VALID_USER_SHOW, id: "d-bad-js", ticketUrl: "javascript:void(0)" },
        { ...VALID_USER_SHOW, id: "d-good", ticketUrl: "https://tickets.example.com/3" },
      ]),
    );
    assert.equal(parsedDelta.find((s) => s.id === "d-bad-js")?.ticketUrl, undefined);
    assert.equal(parsedDelta.find((s) => s.id === "d-good")?.ticketUrl, "https://tickets.example.com/3");
  });
});

class MemoryStorage implements Storage {
  private map = new Map<string, string>();
  setItemHook?: (key: string, value: string, store: Map<string, string>) => void;

  get length() {
    return this.map.size;
  }

  clear() {
    this.map.clear();
  }

  getItem(key: string) {
    return this.map.has(key) ? this.map.get(key)! : null;
  }

  key(index: number) {
    return [...this.map.keys()][index] ?? null;
  }

  removeItem(key: string) {
    this.map.delete(key);
  }

  setItem(key: string, value: string) {
    if (this.setItemHook) {
      this.setItemHook(key, value, this.map);
      return;
    }
    this.map.set(key, String(value));
  }

  keys() {
    return [...this.map.keys()];
  }
}

function withMockStorage(fn: (storage: MemoryStorage) => void) {
  const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const mock = new MemoryStorage();
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    writable: true,
    value: mock,
  });
  try {
    fn(mock);
  } finally {
    if (previous) {
      Object.defineProperty(globalThis, "localStorage", previous);
    } else {
      delete (globalThis as { localStorage?: unknown }).localStorage;
    }
  }
}

const VALID_USER_SHOW: Show = {
  id: "user-2027-01-15-austin",
  comedianId: "jeff-arcuri",
  title: "Jeff Arcuri",
  venue: "Paramount Theatre",
  city: "Austin",
  region: "TX",
  country: "US",
  date: "2027-01-15",
  time: "19:30",
  source: "user",
};

const VALID_LOOKUP_SHOW: Show = {
  id: "lookup-2027-02-20-seattle",
  comedianId: "dave-chappelle",
  title: "Dave Chappelle Live",
  venue: "Moore Theatre",
  city: "Seattle",
  date: "2027-02-20",
  source: "lookup",
  lat: 47.6114,
  lng: -122.3419,
};

describe("delta persistence and overlay", () => {
  it("leaves zero storage keys for a first-time visitor with no added shows", () => {
    withMockStorage((storage) => {
      const state = load();
      assert.equal(state.comedians.length, SEED_COMEDIANS.length);
      assert.equal(state.shows.length, SEED_SHOWS.length);
      assert.deepEqual(storage.keys(), []);

      assert.equal(persistDeltaShows(state.shows), true);
      assert.deepEqual(storage.keys(), []);
    });
  });

  it("writes only user and lookup shows to the delta key and removes it when empty", () => {
    withMockStorage((storage) => {
      const mixed: Show[] = [
        SEED_SHOWS[0]!,
        VALID_USER_SHOW,
        VALID_LOOKUP_SHOW,
        {
          id: "sample-1",
          comedianId: "jeff-arcuri",
          title: "Sample",
          venue: "Club",
          city: "Boston",
          date: "2027-03-01",
          source: "sample",
        },
      ];

      assert.equal(persistDeltaShows(mixed), true);
      assert.deepEqual(storage.keys(), [DELTA_KEY]);

      const stored = JSON.parse(storage.getItem(DELTA_KEY)!) as Show[];
      assert.deepEqual(
        stored.map((s) => s.id),
        [VALID_USER_SHOW.id, VALID_LOOKUP_SHOW.id],
      );

      const reloaded = load();
      assert.equal(reloaded.shows.length, SEED_SHOWS.length + 2);
      assert.equal(
        reloaded.shows.some((s) => s.id === VALID_USER_SHOW.id),
        true,
      );
      assert.equal(
        reloaded.shows.some((s) => s.id === VALID_LOOKUP_SHOW.id),
        true,
      );

      assert.equal(persistDeltaShows(SEED_SHOWS), true);
      assert.equal(storage.getItem(DELTA_KEY), null);
      assert.deepEqual(storage.keys(), []);
    });
  });
});

describe("one-time legacy migration and eviction", () => {
  it("migrates user and lookup shows from v26..v4, deletes all legacy keys, and preserves theme", () => {
    withMockStorage((storage) => {
      storage.setItem("comedian-tracker:theme", "light");
      for (const key of LEGACY_KEYS) {
        storage.setItem(
          key,
          JSON.stringify({
            comedians: [{ id: "old-jeff", name: "Jeff Arcuri", color: "#fff" }],
            shows: [
              {
                id: "stale-listed",
                comedianId: "old-jeff",
                title: "Old Tour",
                venue: "Old Club",
                city: "Nowhere",
                date: "2026-01-01",
                source: "listed",
              },
            ],
          }),
        );
      }

      storage.setItem(
        "comedian-tracker:v26",
        JSON.stringify({
          comedians: [{ id: "old-jeff", name: "Jeff Arcuri", color: "#fff" }],
          shows: [
            {
              id: "stale-listed",
              comedianId: "old-jeff",
              title: "Old Tour",
              venue: "Old Club",
              city: "Nowhere",
              date: "2026-01-01",
              source: "listed",
            },
            { ...VALID_USER_SHOW, comedianId: "old-jeff" },
            VALID_LOOKUP_SHOW,
          ],
          savedShowIds: ["ja-2026-12-17-denver", VALID_USER_SHOW.id],
        }),
      );

      const loaded = load();
      assert.equal(loaded.comedians.length, SEED_COMEDIANS.length);
      assert.equal(loaded.shows.length, SEED_SHOWS.length + 2);
      assert.equal(
        loaded.shows.some((s) => s.id === "stale-listed"),
        false,
      );
      const migratedUser = loaded.shows.find((s) => s.id === VALID_USER_SHOW.id);
      assert.equal(migratedUser?.comedianId, "jeff-arcuri");
      assert.equal(
        loaded.shows.some((s) => s.id === VALID_LOOKUP_SHOW.id),
        true,
      );
      assert.deepEqual(loaded.savedShowIds, [
        "ja-2026-12-17-denver",
        VALID_USER_SHOW.id,
      ]);

      for (const key of LEGACY_KEYS) {
        assert.equal(storage.getItem(key), null, `${key} should be removed`);
      }
      assert.equal(storage.getItem("comedian-tracker:theme"), "light");
      assert.notEqual(storage.getItem(DELTA_KEY), null);
      assert.notEqual(storage.getItem(SAVED_SHOWS_KEY), null);
    });
  });

  it("removes all legacy keys and writes no delta key when legacy snapshots have no user/lookup shows", () => {
    withMockStorage((storage) => {
      storage.setItem("comedian-tracker:theme", "dark");
      storage.setItem(
        "comedian-tracker:v20",
        JSON.stringify({ comedians: SEED_COMEDIANS, shows: SEED_SHOWS }),
      );
      storage.setItem(
        "comedian-tracker:v4",
        JSON.stringify({ comedians: [], shows: [] }),
      );

      const loaded = load();
      assert.equal(loaded.shows.length, SEED_SHOWS.length);
      assert.deepEqual(storage.keys(), ["comedian-tracker:theme"]);
    });
  });

  it("evictLegacyKeys removes versioned keys while preserving theme, delta key, and unrelated keys", () => {
    withMockStorage((storage) => {
      storage.setItem("comedian-tracker:theme", "light");
      storage.setItem(DELTA_KEY, JSON.stringify([VALID_USER_SHOW]));
      storage.setItem("comedian-tracker:v23", "{}");
      storage.setItem("comedian-tracker:v4", "{}");
      storage.setItem("comedian-tracker:v3", "{}");
      storage.setItem("comedian-tracker:v1", "{}");
      storage.setItem("comedian-tracker:v99", "{}");
      storage.setItem("comedian-tracker:v23-backup", "keep-me");
      storage.setItem("other-app:v1", "unrelated");

      evictLegacyKeys();
      assert.deepEqual(storage.keys().sort(), [
        "comedian-tracker:theme",
        DELTA_KEY,
        "comedian-tracker:v23-backup",
        "other-app:v1",
      ]);
    });
  });
});

describe("runtime validation of malformed stored items", () => {
  it("drops null, missing city/date, invalid date, invalid source, and bad optional types", () => {
    const rawShows = [
      null,
      "not-an-object",
      [],
      { ...VALID_USER_SHOW, id: "   " },
      { ...VALID_USER_SHOW, city: undefined },
      { ...VALID_USER_SHOW, date: undefined },
      { ...VALID_USER_SHOW, date: "12/10/2026" },
      { ...VALID_USER_SHOW, source: "bogus" },
      { ...VALID_USER_SHOW, lat: "47.6" },
      { ...VALID_USER_SHOW, lng: Number.NaN },
      { ...VALID_USER_SHOW, sample: "true" },
      { ...VALID_USER_SHOW, region: 123 },
      VALID_USER_SHOW,
      VALID_LOOKUP_SHOW,
    ];

    assert.equal(isValidShow(null), false);
    assert.equal(isValidShow(VALID_USER_SHOW), true);

    const parsedState = parseState(
      JSON.stringify({
        comedians: [null, { id: "", name: "Bad" }, { id: "jeff-arcuri", name: "Jeff Arcuri", color: "#fff" }],
        shows: rawShows,
      }),
    );
    assert.ok(parsedState);
    assert.equal(parsedState.comedians.length, 1);
    assert.deepEqual(
      parsedState.shows.map((s) => s.id),
      [VALID_USER_SHOW.id, VALID_LOOKUP_SHOW.id],
    );

    const parsedDelta = parseDeltaShows(JSON.stringify([...rawShows, SEED_SHOWS[0]]));
    assert.deepEqual(
      parsedDelta.map((s) => s.id),
      [VALID_USER_SHOW.id, VALID_LOOKUP_SHOW.id],
    );
  });

  it("loads cleanly when stored JSON is corrupted or contains malformed entries", () => {
    withMockStorage((storage) => {
      storage.setItem(DELTA_KEY, "{not valid json");
      const fromCorrupt = load();
      assert.equal(fromCorrupt.shows.length, SEED_SHOWS.length);

      storage.setItem(
        DELTA_KEY,
        JSON.stringify([null, { id: "bad", comedianId: "jeff-arcuri", title: "X", venue: "Y" }, VALID_USER_SHOW]),
      );
      const fromMixed = load();
      assert.equal(fromMixed.shows.length, SEED_SHOWS.length + 1);
      assert.equal(
        fromMixed.shows.some((s) => s.id === VALID_USER_SHOW.id),
        true,
      );
    });
  });
});

describe("quota exceeded recovery", () => {
  it("evicts legacy keys and retries once on QuotaExceededError without throwing", () => {
    withMockStorage((storage) => {
      storage.setItem("comedian-tracker:theme", "light");
      storage.setItem("comedian-tracker:v23", "x".repeat(100));
      storage.setItem("comedian-tracker:v12", "x".repeat(100));

      let attempts = 0;
      storage.setItemHook = (key, value, map) => {
        attempts += 1;
        if (map.has("comedian-tracker:v23")) {
          const err = new Error("Storage quota exceeded");
          err.name = "QuotaExceededError";
          throw err;
        }
        map.set(key, value);
      };

      const ok = writeKey(DELTA_KEY, JSON.stringify([VALID_USER_SHOW]));
      assert.equal(ok, true);
      assert.equal(attempts, 2);
      assert.equal(storage.getItem("comedian-tracker:v23"), null);
      assert.equal(storage.getItem("comedian-tracker:v12"), null);
      assert.equal(storage.getItem("comedian-tracker:theme"), "light");
      assert.equal(storage.getItem(DELTA_KEY), JSON.stringify([VALID_USER_SHOW]));
    });
  });

  it("returns false gracefully when quota retry still fails or storage is blocked", () => {
    withMockStorage((storage) => {
      storage.setItem("comedian-tracker:v23", "{}");
      storage.setItemHook = () => {
        const err = new Error("Still full");
        err.name = "QuotaExceededError";
        throw err;
      };

      assert.equal(writeKey(DELTA_KEY, "[]"), false);
      assert.equal(storage.getItem("comedian-tracker:v23"), null);

      storage.setItemHook = () => {
        throw new Error("SecurityError");
      };
      assert.equal(writeKey(DELTA_KEY, "[]"), false);
    });
  });

  it("falls back silently when storage throws in private or blocked mode", () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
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
    Object.defineProperty(globalThis, "localStorage", {
      value: blockedStorage,
      configurable: true,
      writable: true,
    });
    try {
      assert.doesNotThrow(() => evictLegacyKeys());
      assert.equal(writeKey(DELTA_KEY, "[]"), false);
      assert.equal(persistDeltaShows([VALID_USER_SHOW]), false);
      const loaded = load();
      assert.equal(loaded.shows.length, SEED_SHOWS.length);
    } finally {
      if (previous) {
        Object.defineProperty(globalThis, "localStorage", previous);
      } else {
        delete (globalThis as { localStorage?: unknown }).localStorage;
      }
    }
  });
});
