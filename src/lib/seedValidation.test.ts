import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";
import {
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  validateSeedData,
} from "./seedValidation";

describe("validateSeedData", () => {
  it("passes on all 9 committed seed files and all 14 roster comedians", () => {
    assert.equal(SEED_COMEDIANS.length, 14);
    assert.ok(SEED_SHOWS.length > 300);

    const result = validateSeedData({
      comedians: SEED_COMEDIANS,
      shows: SEED_SHOWS,
      activeFeedComedianIds: ["andrew-schulz"],
    });
    assert.equal(result.ok, true);
    assert.deepEqual(result.missingComedian, []);
    assert.deepEqual(result.missingFields, []);
    assert.deepEqual(result.duplicateIds, []);
    assert.deepEqual(result.sampleRows, []);
    assert.deepEqual(result.belowFloorFeeds, []);
  });

  it("allows adding or removing a night on Andrew Schulz as long as the non-empty bound passes", () => {
    const fewer = SEED_SHOWS.filter((s) => s.id !== "as-2026-09-11-new-brunswick");
    const fewerResult = validateSeedData({
      comedians: SEED_COMEDIANS,
      shows: fewer,
      activeFeedComedianIds: ["andrew-schulz"],
    });
    assert.equal(fewerResult.ok, true);

    const more = [
      ...SEED_SHOWS,
      {
        id: "as-2027-02-01-miami",
        comedianId: "andrew-schulz",
        city: "Miami",
        date: "2027-02-01",
        source: "listed",
      },
    ];
    const moreResult = validateSeedData({
      comedians: SEED_COMEDIANS,
      shows: more,
      activeFeedComedianIds: ["andrew-schulz"],
    });
    assert.equal(moreResult.ok, true);
  });

  it("fails when an active feed drops to 0 nights or below a configurable safety floor", () => {
    const withoutSchulz = SEED_SHOWS.filter((s) => s.comedianId !== "andrew-schulz");
    const zeroResult = validateSeedData({
      comedians: SEED_COMEDIANS,
      shows: withoutSchulz,
      activeFeedComedianIds: ["andrew-schulz"],
    });
    assert.equal(zeroResult.ok, false);
    assert.deepEqual(zeroResult.belowFloorFeeds, [
      { comedianId: "andrew-schulz", count: 0, min: 1 },
    ]);

    const fourSchulz = [
      ...withoutSchulz,
      ...SEED_SHOWS.filter((s) => s.comedianId === "andrew-schulz").slice(0, 4),
    ];
    const belowFloor = validateSeedData({
      comedians: SEED_COMEDIANS,
      shows: fourSchulz,
      activeFeedComedianIds: ["andrew-schulz"],
      minActiveFeedNights: 5,
    });
    assert.equal(belowFloor.ok, false);
    assert.deepEqual(belowFloor.belowFloorFeeds, [
      { comedianId: "andrew-schulz", count: 4, min: 5 },
    ]);

    const meetsFloor = validateSeedData({
      comedians: SEED_COMEDIANS,
      shows: fourSchulz,
      activeFeedComedianIds: ["andrew-schulz"],
      minActiveFeedNights: 4,
    });
    assert.equal(meetsFloor.ok, true);
  });

  it("fails clearly on unknown comedianId, missing fields, duplicate IDs, and sample flags", () => {
    const result = validateSeedData({
      comedians: [{ id: "andrew-schulz", name: "Andrew Schulz" }],
      shows: [
        { id: "ok-1", comedianId: "andrew-schulz", city: "Austin", date: "2027-01-10", source: "listed" },
        { id: "bad-comedian", comedianId: "unknown-comic", city: "Austin", date: "2027-01-11" },
        { id: "missing-city", comedianId: "andrew-schulz", city: "   ", date: "2027-01-12" },
        { id: "ok-1", comedianId: "andrew-schulz", city: "Dallas", date: "2027-01-13" },
        { id: "sample-flag", comedianId: "andrew-schulz", city: "Houston", date: "2027-01-14", sample: true },
        { id: "sample-source", comedianId: "andrew-schulz", city: "Houston", date: "2027-01-15", source: "sample" },
      ],
      activeFeedComedianIds: ["andrew-schulz"],
    });

    assert.equal(result.ok, false);
    assert.deepEqual(result.missingComedian, ["bad-comedian"]);
    assert.deepEqual(result.missingFields, ["missing-city"]);
    assert.deepEqual(result.duplicateIds, ["ok-1"]);
    assert.deepEqual(result.sampleRows, ["sample-flag", "sample-source"]);
  });
});

describe("HTTP timeout and status helpers", () => {
  it("passes an AbortSignal and rejects non-2xx responses without calling response.json()", async () => {
    let seenSignal: AbortSignal | null | undefined;
    let jsonCalled = false;

    const mockFetch: typeof fetch = async (_input, init) => {
      seenSignal = init?.signal;
      return {
        ok: false,
        status: 500,
        statusText: "Internal Server Error",
        json: async () => {
          jsonCalled = true;
          return {};
        },
        text: async () => "<html>error</html>",
      } as Response;
    };

    await assert.rejects(
      fetchJsonWithTimeout("https://example.com/drop.json", {
        timeoutMs: 5000,
        fetchImpl: mockFetch,
      }),
      /HTTP 500 Internal Server Error/,
    );
    assert.ok(seenSignal instanceof AbortSignal);
    assert.equal(jsonCalled, false);

    await assert.rejects(
      fetchTextWithTimeout("https://example.com/page.html", {
        timeoutMs: 5000,
        fetchImpl: mockFetch,
      }),
      /HTTP 500 Internal Server Error/,
    );
  });

  it("aborts stalled requests when the timeout elapses", async () => {
    const stalledFetch: typeof fetch = (_input, init) =>
      new Promise<Response>((_resolve, reject) => {
        const keepAlive = setTimeout(() => {}, 5_000);
        init?.signal?.addEventListener("abort", () => {
          clearTimeout(keepAlive);
          reject(init.signal?.reason ?? new Error("aborted"));
        });
      });

    await assert.rejects(
      fetchJsonWithTimeout("https://example.com/slow.json", {
        timeoutMs: 25,
        fetchImpl: stalledFetch,
      }),
      (err: unknown) => err instanceof Error && /timeout|abort/i.test(err.name + " " + err.message),
    );
  });

  it("enforces maxBytes on Content-Length and streamed response bodies", async () => {
    const oversizedHeaderFetch: typeof fetch = async () =>
      new Response("ok", {
        status: 200,
        headers: { "content-length": "1024" },
      });

    await assert.rejects(
      fetchTextWithTimeout("https://example.com/big.html", {
        maxBytes: 100,
        fetchImpl: oversizedHeaderFetch,
      }),
      /Response too large/,
    );

    const oversizedStreamFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ data: "x".repeat(200) }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    await assert.rejects(
      fetchJsonWithTimeout("https://example.com/big.json", {
        maxBytes: 100,
        fetchImpl: oversizedStreamFetch,
      }),
      /exceeded 100 byte limit/,
    );

    const smallJsonFetch: typeof fetch = async () =>
      new Response(JSON.stringify({ ok: true }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });

    assert.deepEqual(
      await fetchJsonWithTimeout("https://example.com/small.json", {
        maxBytes: 100,
        fetchImpl: smallJsonFetch,
      }),
      { ok: true },
    );
  });
});
