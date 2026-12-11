import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  mergeLayloShows,
  nightsFromLayloTitle,
  parseLayloDrop,
  regionCode,
} from "./parseLaylo";

describe("nightsFromLayloTitle", () => {
  it("expands a two-night club stop", () => {
    const parsed = nightsFromLayloTitle(
      "Stress Factory - Sept 11-12, 2026 - SOLD OUT",
    );
    assert.deepEqual(parsed, {
      venue: "Stress Factory",
      dates: ["2026-09-11", "2026-09-12"],
    });
  });
  it("handles mixed-case months and multiple ' - ' separators", () => {
    assert.deepEqual(
      nightsFromLayloTitle("Comedy Club - Downtown - sEpTeMbEr 11-12, 2026 - SOLD OUT"),
      {
        venue: "Comedy Club - Downtown",
        dates: ["2026-09-11", "2026-09-12"],
      },
    );
  });

  it("rejects titles exceeding the maximum length guard", () => {
    const overlong = `${"A".repeat(520)} - Sept 11-12, 2026`;
    assert.equal(nightsFromLayloTitle(overlong), null);
  });

  it("runs in linear time on repeated trailing whitespace without a separator", () => {
    const start = performance.now();
    const nights = parseLayloDrop({
      orderedSubProducts: [{ title: "a" + " ".repeat(40000) }],
    });
    const elapsedMs = performance.now() - start;
    assert.deepEqual(nights, []);
    assert.ok(
      elapsedMs < 50,
      `Expected linear-time parse (< 50 ms), took ${elapsedMs.toFixed(1)} ms`,
    );
  });
});

describe("parseLayloDrop", () => {
  it("returns one row per calendar day and swaps inverted lat/lng", () => {
    const nights = parseLayloDrop({
      orderedSubProducts: [
        {
          title: "Stress Factory - Sept 11-12, 2026 - SOLD OUT",
          link: "https://newbrunswick.stressfactory.com/events/142216?token=abc",
          location: {
            name: "New Brunswick",
            latitude: -74.4518188,
            longitude: 40.4862157,
            state: { name: "New Jersey" },
            country: { name: "United States" },
          },
        },
        {
          title: "Funny Bone - Dec 11-12, 2026",
          link: "https://www.etix.com/ticket/e/1060481/andrew-schulz-columbus-funny-bone-comedy-club-columbus",
          location: {
            name: "Columbus",
            latitude: -82.99879419999999,
            longitude: 39.9611755,
            state: { name: "Ohio" },
            country: { name: "United States" },
          },
        },
      ],
    });
    assert.equal(nights.length, 4);
    assert.equal(nights[0]?.city, "New Brunswick");
    assert.equal(nights[0]?.lat, 40.4862157);
    assert.equal(nights[0]?.lng, -74.4518188);
    assert.equal(nights[0]?.ticketUrl, "https://newbrunswick.stressfactory.com/events/142216");
    assert.equal(nights.at(-1)?.city, "Columbus");
    assert.equal(nights.at(-1)?.date, "2026-12-12");
  });

  it("expands the official 8-stop homepage drop to 16 calendar nights", () => {
    const nights = parseLayloDrop({
      orderedSubProducts: [
        { title: "Stress Factory - Sept 11-12, 2026 - SOLD OUT", location: { name: "New Brunswick", state: { name: "New Jersey" }, country: { name: "United States" } }, link: "https://newbrunswick.stressfactory.com/events/142216" },
        { title: "Houston Improv - Sept 18-19, 2026 - SOLD OUT", location: { name: "Houston", state: { name: "Texas" }, country: { name: "United States" } }, link: "https://improvtx.com/houston/comic/andrew+schulz/" },
        { title: "Levity Live - Sept 25-26, 2026 - SOLD OUT", location: { name: "West Nyack", state: { name: "New York" }, country: { name: "United States" } }, link: "https://levitylive.com/nyack/comic/andrew+schulz/" },
        { title: "Helium Comedy Club - Oct 23-24, 2026", location: { name: "Indianapolis", state: { name: "Indiana" }, country: { name: "United States" } }, link: "https://indianapolis.heliumcomedy.com/events/142211" },
        { title: "Stardome Comedy Club - Nov 6-7, 2026", location: { name: "Birmingham", state: { name: "Alabama" }, country: { name: "United States" } }, link: "https://www.stardome.com/events/142204" },
        { title: "Hilarities - Nov 13-14, 2026", location: { name: "Cleveland", state: { name: "Ohio" }, country: { name: "United States" } }, link: "https://hilarities.com/events/142270" },
        { title: "Goodnights Comedy Club - Dec 4-5, 2026", location: { name: "Raleigh", state: { name: "North Carolina" }, country: { name: "United States" } }, link: "https://www.goodnightscomedy.com/events/142206" },
        { title: "Funny Bone - Dec 11-12, 2026", location: { name: "Columbus", state: { name: "Ohio" }, country: { name: "United States" } }, link: "https://www.etix.com/ticket/e/1060481/andrew-schulz-columbus-funny-bone-comedy-club-columbus" },
      ],
    });
    assert.equal(nights.length, 16);
    assert.deepEqual(
      nights.map((night) => `${night.date} ${night.city}`),
      [
        "2026-09-11 New Brunswick",
        "2026-09-12 New Brunswick",
        "2026-09-18 Houston",
        "2026-09-19 Houston",
        "2026-09-25 West Nyack",
        "2026-09-26 West Nyack",
        "2026-10-23 Indianapolis",
        "2026-10-24 Indianapolis",
        "2026-11-06 Birmingham, AL",
        "2026-11-07 Birmingham, AL",
        "2026-11-13 Cleveland",
        "2026-11-14 Cleveland",
        "2026-12-04 Raleigh",
        "2026-12-05 Raleigh",
        "2026-12-11 Columbus",
        "2026-12-12 Columbus",
      ],
    );
  });

  it("drops non-HTTP ticket links while preserving valid http and https links", () => {
    const baseLocation = {
      name: "Seattle",
      state: { name: "Washington" },
      country: { name: "United States" },
    };
    const cases = [
      { link: "javascript:/*inert-marker*/void(0)?utm_source=test", expected: undefined },
      { link: "JaVaScRiPt:void(0)?a=1", expected: undefined },
      { link: "  javascript:void(0)", expected: undefined },
      { link: "data:text/plain,inert-marker", expected: undefined },
      { link: "vbscript:msgbox(1)", expected: undefined },
      { link: "http://club.example.com/tickets?utm=1", expected: "http://club.example.com/tickets" },
      { link: "https://club.example.com/tickets?utm=1", expected: "https://club.example.com/tickets" },
    ];
    for (const { link, expected } of cases) {
      const nights = parseLayloDrop({
        orderedSubProducts: [
          {
            title: "Test Comedy Club - Dec 15, 2026",
            link,
            location: baseLocation,
          },
        ],
      });
      assert.equal(nights.length, 1);
      assert.equal(nights[0]?.ticketUrl, expected, `link=${link}`);
    }
  });

  it("maps all 50 US states and DC to two-letter postal codes and preserves non-US regions", () => {
    const allStatesAndDc: [string, string][] = [
      ["Alabama", "AL"],
      ["Alaska", "AK"],
      ["Arizona", "AZ"],
      ["Arkansas", "AR"],
      ["California", "CA"],
      ["Colorado", "CO"],
      ["Connecticut", "CT"],
      ["Delaware", "DE"],
      ["District of Columbia", "DC"],
      ["Florida", "FL"],
      ["Georgia", "GA"],
      ["Hawaii", "HI"],
      ["Idaho", "ID"],
      ["Illinois", "IL"],
      ["Indiana", "IN"],
      ["Iowa", "IA"],
      ["Kansas", "KS"],
      ["Kentucky", "KY"],
      ["Louisiana", "LA"],
      ["Maine", "ME"],
      ["Maryland", "MD"],
      ["Massachusetts", "MA"],
      ["Michigan", "MI"],
      ["Minnesota", "MN"],
      ["Mississippi", "MS"],
      ["Missouri", "MO"],
      ["Montana", "MT"],
      ["Nebraska", "NE"],
      ["Nevada", "NV"],
      ["New Hampshire", "NH"],
      ["New Jersey", "NJ"],
      ["New Mexico", "NM"],
      ["New York", "NY"],
      ["North Carolina", "NC"],
      ["North Dakota", "ND"],
      ["Ohio", "OH"],
      ["Oklahoma", "OK"],
      ["Oregon", "OR"],
      ["Pennsylvania", "PA"],
      ["Rhode Island", "RI"],
      ["South Carolina", "SC"],
      ["South Dakota", "SD"],
      ["Tennessee", "TN"],
      ["Texas", "TX"],
      ["Utah", "UT"],
      ["Vermont", "VT"],
      ["Virginia", "VA"],
      ["Washington", "WA"],
      ["West Virginia", "WV"],
      ["Wisconsin", "WI"],
      ["Wyoming", "WY"],
    ];

    assert.equal(allStatesAndDc.length, 51);

    for (const [stateName, code] of allStatesAndDc) {
      assert.equal(regionCode(stateName), code);
      const nights = parseLayloDrop({
        orderedSubProducts: [
          {
            title: "Comedy Club - Jan 10, 2027",
            link: "https://example.com/tickets",
            location: {
              name: "Test City",
              state: { name: stateName },
              country: { name: "United States" },
            },
          },
        ],
      });
      assert.equal(nights.length, 1);
      assert.equal(nights[0]?.region, code);
    }

    assert.equal(regionCode("Ontario"), "Ontario");
    assert.equal(regionCode("England"), "England");
    const nonUs = parseLayloDrop({
      orderedSubProducts: [
        {
          title: "Massey Hall - Feb 2, 2027",
          link: "https://example.com/toronto",
          location: {
            name: "Toronto",
            state: { name: "Ontario" },
            country: { name: "Canada" },
          },
        },
      ],
    });
    assert.equal(nonUs[0]?.region, "Ontario");
    assert.equal(nonUs[0]?.country, "Canada");
  });
});

describe("mergeLayloShows", () => {
  it("preserves curated id, time, and notes when incoming Laylo rows omit them", () => {
    const existing = [
      {
        id: "as-2026-09-25-westnyack",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        country: "US",
        date: "2026-09-25",
        ticketUrl: "https://levitylive.com/nyack/comic/andrew+schulz/",
        notes: "Sold out early",
        source: "listed",
      },
      {
        id: "as-2026-09-26-westnyack",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        country: "US",
        date: "2026-09-26",
        ticketUrl: "https://levitylive.com/nyack/comic/andrew+schulz/",
        source: "listed",
      },
      {
        id: "as-2026-12-11-columbus",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Funny Bone",
        city: "Columbus",
        region: "OH",
        country: "US",
        date: "2026-12-11",
        time: "19:00",
        ticketUrl: "https://www.etix.com/ticket/e/1060481/andrew-schulz-columbus-funny-bone-comedy-club-columbus",
        source: "listed",
      },
      {
        id: "as-2026-12-12-columbus",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Funny Bone",
        city: "Columbus",
        region: "OH",
        country: "US",
        date: "2026-12-12",
        time: "18:30",
        ticketUrl: "https://www.etix.com/ticket/e/1060481/andrew-schulz-columbus-funny-bone-comedy-club-columbus",
        source: "listed",
      },
      {
        id: "as-2027-01-08-raleigh",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Goodnights Comedy Club",
        city: "Raleigh",
        region: "NC",
        country: "US",
        date: "2027-01-08",
        time: "19:00",
        ticketUrl: "https://www.goodnightscomedy.com/events/142206",
        source: "listed",
      },
      {
        id: "as-2027-01-09-raleigh",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Goodnights Comedy Club",
        city: "Raleigh",
        region: "NC",
        country: "US",
        date: "2027-01-09",
        time: "19:00",
        ticketUrl: "https://www.goodnightscomedy.com/events/142206",
        source: "listed",
      },
    ];

    const incoming = [
      {
        id: "as-2026-09-25-west-nyack",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Levity Live",
        city: "west  nyack",
        region: "NY",
        country: "US",
        date: "2026-09-25",
        ticketUrl: "https://levitylive.com/nyack/comic/andrew+schulz/",
        source: "listed",
      },
      {
        id: "as-2026-09-26-west-nyack",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Levity Live",
        city: "West Nyack",
        region: "NY",
        country: "US",
        date: "2026-09-26",
        ticketUrl: "https://levitylive.com/nyack/comic/andrew+schulz/",
        source: "listed",
      },
      {
        id: "as-2026-12-11-columbus",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Funny Bone",
        city: "Columbus",
        region: "OH",
        country: "US",
        date: "2026-12-11",
        ticketUrl: "https://www.etix.com/ticket/e/1060481/andrew-schulz-columbus-funny-bone-comedy-club-columbus",
        source: "listed",
      },
      {
        id: "as-2026-12-12-columbus",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Funny Bone",
        city: "Columbus",
        region: "OH",
        country: "US",
        date: "2026-12-12",
        ticketUrl: "https://www.etix.com/ticket/e/1060481/andrew-schulz-columbus-funny-bone-comedy-club-columbus",
        source: "listed",
      },
      {
        id: "as-2027-01-08-raleigh",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Goodnights Comedy Club",
        city: "Raleigh",
        region: "NC",
        country: "US",
        date: "2027-01-08",
        ticketUrl: "https://www.goodnightscomedy.com/events/142206",
        source: "listed",
      },
      {
        id: "as-2027-01-09-raleigh",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Goodnights Comedy Club",
        city: "Raleigh",
        region: "NC",
        country: "US",
        date: "2027-01-09",
        ticketUrl: "https://www.goodnightscomedy.com/events/142206",
        source: "listed",
      },
      {
        id: "as-2027-02-14-miami",
        comedianId: "andrew-schulz",
        title: "Andrew Schulz",
        venue: "Miami Improv",
        city: "Miami",
        region: "FL",
        country: "US",
        date: "2027-02-14",
        ticketUrl: "https://example.com/miami",
        source: "listed",
      },
    ];

    const merged = mergeLayloShows(existing, incoming);
    assert.equal(merged.length, 7);
    assert.equal(merged[0]?.id, "as-2026-09-25-westnyack");
    assert.equal(merged[0]?.notes, "Sold out early");
    assert.equal(merged[1]?.id, "as-2026-09-26-westnyack");
    assert.equal(merged[2]?.time, "19:00");
    assert.equal(merged[3]?.time, "18:30");
    assert.equal(merged[4]?.time, "19:00");
    assert.equal(merged[5]?.time, "19:00");
    assert.equal(merged[6]?.id, "as-2027-02-14-miami");
    assert.equal(merged[6]?.time, undefined);
  });

  it("uses incoming time and notes when the incoming feed provides them", () => {
    const existing = [
      {
        id: "as-2026-12-11-columbus",
        comedianId: "andrew-schulz",
        city: "Columbus",
        date: "2026-12-11",
        time: "19:00",
        notes: "Old note",
      },
    ];
    const incoming = [
      {
        id: "as-2026-12-11-columbus-new",
        comedianId: "andrew-schulz",
        city: "Columbus",
        date: "2026-12-11",
        time: "20:00",
        notes: "Updated note",
      },
    ];

    const merged = mergeLayloShows(existing, incoming);
    assert.equal(merged[0]?.id, "as-2026-12-11-columbus");
    assert.equal(merged[0]?.time, "20:00");
    assert.equal(merged[0]?.notes, "Updated note");
  });
});
