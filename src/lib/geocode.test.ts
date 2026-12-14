import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  buildCityEntry,
  DEFAULT_NOMINATIM_USER_AGENT,
  findUnmappedShows,
  formatNominatimQuery,
  geocodeMissingCities,
  MIN_NOMINATIM_INTERVAL_MS,
} from "./geocode";
import type { CityCoord, Show } from "../types";

function makeShow(id: string, city: string, extra: Partial<Show> = {}): Show {
  return {
    id,
    comedianId: "test-comic",
    title: "Test Tour",
    venue: "Comedy Club",
    city,
    date: "2027-02-01",
    source: "listed",
    ...extra,
  };
}

describe("formatNominatimQuery", () => {
  it("joins city, region, and country without duplicating region already in city", () => {
    assert.equal(
      formatNominatimQuery({ city: "Tulsa", region: "OK", country: "US" }),
      "Tulsa, OK, US",
    );
    assert.equal(
      formatNominatimQuery({ city: "Portland, ME", region: "ME", country: "US" }),
      "Portland, ME, US",
    );
    assert.equal(
      formatNominatimQuery({ city: "Oslo", country: "Norway" }),
      "Oslo, Norway",
    );
  });
});

describe("buildCityEntry", () => {
  it("rounds coordinates to 4 decimal places and adds qualified aliases", () => {
    const entry = buildCityEntry(
      { city: "Tulsa", region: "OK", country: "US" },
      36.1539816,
      -95.992775,
      [],
    );
    assert.deepEqual(entry, {
      city: "Tulsa",
      lat: 36.154,
      lng: -95.9928,
      aliases: ["tulsa, ok"],
    });
  });

  it("disambiguates duplicate city names when a bare city already exists", () => {
    const existing: CityCoord[] = [
      { city: "Portland", lat: 45.5152, lng: -122.6784, aliases: ["portland, or"] },
      { city: "Birmingham", lat: 52.4862, lng: -1.8904, aliases: ["birmingham, uk"] },
    ];

    const portlandMe = buildCityEntry(
      { city: "Portland", region: "ME", country: "US" },
      43.659099,
      -70.256819,
      existing,
    );
    assert.deepEqual(portlandMe, {
      city: "Portland, ME",
      lat: 43.6591,
      lng: -70.2568,
      aliases: ["portland me"],
    });

    const bhamAl = buildCityEntry(
      { city: "Birmingham", region: "AL", country: "US" },
      33.518589,
      -86.810357,
      existing,
    );
    assert.deepEqual(bhamAl, {
      city: "Birmingham, AL",
      lat: 33.5186,
      lng: -86.8104,
      aliases: ["birmingham al"],
    });
  });

  it("omits aliases when neither region nor country is provided", () => {
    const entry = buildCityEntry({ city: "Basingstoke" }, 51.2667, -1.0876, []);
    assert.deepEqual(entry, {
      city: "Basingstoke",
      lat: 51.2667,
      lng: -1.0876,
    });
  });
});

describe("geocodeMissingCities", () => {
  it("sends descriptive User-Agent, formats query, enforces >=1100ms rate limit, and caches duplicates", async () => {
    const existing: CityCoord[] = [
      { city: "Austin", lat: 30.2672, lng: -97.7431, aliases: ["austin, tx"] },
    ];
    const shows: Show[] = [
      makeShow("s-1", "Austin", { region: "TX", country: "US" }),
      makeShow("s-2", "Tulsa", { region: "OK", country: "US" }),
      makeShow("s-3", "Tulsa", { region: "OK", country: "US", date: "2027-02-02" }),
      makeShow("s-4", "Boise", { region: "ID", country: "US" }),
    ];

    const requests: { url: string; headers: Record<string, string> }[] = [];
    const sleeps: number[] = [];
    let clock = 10_000;

    const fetchImpl: typeof fetch = async (input, init) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      requests.push({ url, headers });
      const parsed = new URL(url);
      const q = parsed.searchParams.get("q");
      if (q === "Tulsa, OK, US") {
        return new Response(
          JSON.stringify([
            { lat: "36.1539816", lon: "-95.992775", display_name: "Tulsa, Tulsa County, Oklahoma, United States" },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      if (q === "Boise, ID, US") {
        return new Response(
          JSON.stringify([
            { lat: "43.6150186", lon: "-116.2023137", display_name: "Boise, Ada County, Idaho, United States" },
          ]),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      return new Response("[]", { status: 200 });
    };

    const result = await geocodeMissingCities(shows, existing, {
      fetchImpl,
      now: () => clock,
      sleep: async (ms) => {
        sleeps.push(ms);
        clock += ms;
      },
    });

    assert.equal(result.failed.length, 0);
    assert.equal(result.resolved.length, 2);
    // Duplicate Tulsa shows should result in only 1 request, plus 1 for Boise = 2 total
    assert.equal(requests.length, 2);
    assert.equal(requests[0].headers["User-Agent"], DEFAULT_NOMINATIM_USER_AGENT);
    assert.equal(requests[0].headers.Accept, "application/json");
    assert.equal(new URL(requests[0].url).searchParams.get("q"), "Tulsa, OK, US");
    assert.equal(new URL(requests[0].url).searchParams.get("format"), "jsonv2");
    // Rate limit enforced between the 2 requests
    assert.deepEqual(sleeps, [MIN_NOMINATIM_INTERVAL_MS]);

    assert.deepEqual(result.resolved[0].showIds, ["s-2", "s-3"]);
    assert.deepEqual(result.resolved[0].entry, {
      city: "Tulsa",
      lat: 36.154,
      lng: -95.9928,
      aliases: ["tulsa, ok"],
    });
    assert.deepEqual(result.resolved[1].entry, {
      city: "Boise",
      lat: 43.615,
      lng: -116.2023,
      aliases: ["boise, id"],
    });
    assert.equal(findUnmappedShows(shows, result.updatedCities).length, 0);
  });

  it("disambiguates two new unmapped cities that share the same bare name in one batch", async () => {
    const shows: Show[] = [
      makeShow("sp-1", "Springfield", { region: "IL", country: "US" }),
      makeShow("sp-2", "Springfield", { region: "MA", country: "US" }),
    ];

    let clock = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const q = new URL(String(input)).searchParams.get("q");
      if (q === "Springfield, IL, US") {
        return new Response(
          JSON.stringify([
            { lat: "39.7817", lon: "-89.6501", display_name: "Springfield, Illinois, US" },
          ]),
          { status: 200 },
        );
      }
      return new Response(
        JSON.stringify([
          { lat: "42.1015", lon: "-72.5898", display_name: "Springfield, Massachusetts, US" },
        ]),
        { status: 200 },
      );
    };

    const result = await geocodeMissingCities(shows, [], {
      fetchImpl,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    assert.equal(result.failed.length, 0);
    assert.deepEqual(
      result.resolved.map((r) => r.entry.city),
      ["Springfield, IL", "Springfield, MA"],
    );
    assert.equal(findUnmappedShows(shows, result.updatedCities).length, 0);
  });

  it("flags ambiguous results when Nominatim returns geographically distinct candidates", async () => {
    const shows: Show[] = [makeShow("amb-1", "Springfield")];
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify([
          { lat: "39.7817", lon: "-89.6501", display_name: "Springfield, Illinois, US" },
          { lat: "42.1015", lon: "-72.5898", display_name: "Springfield, Massachusetts, US" },
        ]),
        { status: 200 },
      );

    const result = await geocodeMissingCities(shows, [], {
      fetchImpl,
      now: () => 0,
      sleep: async () => {},
    });

    assert.equal(result.resolved.length, 1);
    assert.equal(result.resolved[0].ambiguous, true);
    assert.equal(result.resolved[0].candidates.length, 2);
  });

  it("records failures on HTTP errors, empty results, and malformed payloads", async () => {
    const shows: Show[] = [
      makeShow("err-1", "Nowhereville", { region: "ZZ" }),
      makeShow("err-2", "RateLimitedCity", { region: "XX" }),
      makeShow("err-3", "BadPayloadCity", { region: "YY" }),
    ];

    let clock = 0;
    const fetchImpl: typeof fetch = async (input) => {
      const q = new URL(String(input)).searchParams.get("q") ?? "";
      if (q.startsWith("Nowhereville")) {
        return new Response("[]", { status: 200 });
      }
      if (q.startsWith("RateLimitedCity")) {
        return new Response("Too Many Requests", { status: 429, statusText: "Too Many Requests" });
      }
      return new Response(JSON.stringify({ error: "unexpected object" }), { status: 200 });
    };

    const result = await geocodeMissingCities(shows, [], {
      fetchImpl,
      now: () => clock,
      sleep: async (ms) => {
        clock += ms;
      },
    });

    assert.equal(result.resolved.length, 0);
    assert.equal(result.failed.length, 3);
    assert.match(result.failed[0].error, /No geocoding results/);
    assert.match(result.failed[1].error, /HTTP 429/);
    assert.match(result.failed[2].error, /expected a JSON array/);
  });
});
