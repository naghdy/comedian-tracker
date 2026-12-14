import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { SEED_COMEDIANS, SEED_SHOWS } from "./seedData";
import {
  assertPublicHttpsUrl,
  fetchJsonWithTimeout,
  fetchTextWithTimeout,
  isPublicIpAddress,
  validateSeedData,
  type DnsLookupFn,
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

const publicLookup: DnsLookupFn = async () => [{ address: "93.184.216.34", family: 4 }];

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
        lookupImpl: publicLookup,
      }),
      /HTTP 500 Internal Server Error/,
    );
    assert.ok(seenSignal instanceof AbortSignal);
    assert.equal(jsonCalled, false);

    await assert.rejects(
      fetchTextWithTimeout("https://example.com/page.html", {
        timeoutMs: 5000,
        fetchImpl: mockFetch,
        lookupImpl: publicLookup,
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
        lookupImpl: publicLookup,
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
        lookupImpl: publicLookup,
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
        lookupImpl: publicLookup,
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
        lookupImpl: publicLookup,
      }),
      { ok: true },
    );
  });
});

describe("SSRF URL, IP, and redirect validation", () => {
  it("classifies public vs non-public IPv4, IPv6, and IPv4-mapped IPv6 addresses", () => {
    const disallowed = [
      "0.0.0.0",
      "127.0.0.1",
      "127.255.255.254",
      "10.0.0.1",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "100.127.255.254",
      "224.0.0.1",
      "255.255.255.255",
      "::",
      "::1",
      "fe80::1",
      "febf::1",
      "fc00::1",
      "fd12:3456::1",
      "ff02::1",
      "::ffff:127.0.0.1",
      "::ffff:7f00:1",
      "::ffff:10.0.0.1",
      "::ffff:93.184.216.34",
      "not-an-ip",
    ];
    for (const ip of disallowed) {
      assert.equal(isPublicIpAddress(ip), false, `expected ${ip} to be rejected`);
    }

    const allowed = [
      "1.1.1.1",
      "8.8.8.8",
      "93.184.216.34",
      "100.63.255.255",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "2606:2800:220:1:248:1893:25c8:1946",
      "2001:4860:4860::8888",
    ];
    for (const ip of allowed) {
      assert.equal(isPublicIpAddress(ip), true, `expected ${ip} to be allowed`);
    }
  });

  it("rejects non-https schemes, embedded credentials, localhost, and literal private IPs", async () => {
    const fetchCalls: string[] = [];
    const spyFetch: typeof fetch = async (input) => {
      fetchCalls.push(String(input));
      return new Response("ok", { status: 200 });
    };

    const badUrls = [
      "http://example.com/page",
      "file:///etc/passwd",
      "ftp://example.com/file",
      "https://user:pass@example.com/page",
      "https://localhost/page",
      "https://sub.localhost./page",
      "https://127.0.0.1/admin",
      "https://10.0.0.1/internal",
      "https://172.16.5.4/internal",
      "https://192.168.0.10/internal",
      "https://169.254.169.254/latest/meta-data/",
      "https://100.64.0.1/cgnat",
      "https://[::1]/admin",
      "https://[fe80::1]/link-local",
      "https://[fd00::1]/ula",
      "https://[::ffff:127.0.0.1]/mapped",
      "https://[::ffff:7f00:1]/mapped-hex",
    ];

    for (const url of badUrls) {
      await assert.rejects(
        fetchTextWithTimeout(url, { fetchImpl: spyFetch, lookupImpl: publicLookup }),
        (err: unknown) => err instanceof Error,
        `expected ${url} to be rejected`,
      );
    }

    assert.equal(fetchCalls.length, 0);
  });

  it("rejects hostnames whose DNS resolution includes any private or loopback IP", async () => {
    let fetchCalled = false;
    const spyFetch: typeof fetch = async () => {
      fetchCalled = true;
      return new Response("ok", { status: 200 });
    };

    const privateLookup: DnsLookupFn = async () => [
      { address: "93.184.216.34", family: 4 },
      { address: "127.0.0.1", family: 4 },
    ];

    await assert.rejects(
      fetchTextWithTimeout("https://rebind.example.com/events", {
        fetchImpl: spyFetch,
        lookupImpl: privateLookup,
      }),
      /disallowed non-public IP/i,
    );

    await assert.rejects(
      assertPublicHttpsUrl("https://empty.example.com/", async () => []),
      /no addresses/i,
    );

    assert.equal(fetchCalled, false);
  });

  it("rejects HTTP 302 redirects to internal addresses and non-https targets without fetching them", async () => {
    const requestedUrls: string[] = [];
    let redirectBodyCancelled = false;

    const redirectingFetch: typeof fetch = async (input, init) => {
      const target = String(input);
      requestedUrls.push(target);
      assert.equal(init?.redirect, "manual");

      if (target === "https://club.example.com/to-loopback") {
        const body = new ReadableStream({
          cancel() {
            redirectBodyCancelled = true;
          },
        });
        return new Response(body, {
          status: 302,
          headers: { location: "https://127.0.0.1:8080/internal-canary" },
        });
      }
      if (target === "https://club.example.com/to-http") {
        return new Response(null, {
          status: 302,
          headers: { location: "http://club.example.com/insecure" },
        });
      }
      if (target === "https://club.example.com/to-private-dns") {
        return new Response(null, {
          status: 301,
          headers: { location: "https://internal.example.com/secret" },
        });
      }
      return new Response("canary-hit", { status: 200 });
    };

    const selectiveLookup: DnsLookupFn = async (hostname) => {
      if (hostname === "internal.example.com") {
        return [{ address: "169.254.169.254", family: 4 }];
      }
      return [{ address: "93.184.216.34", family: 4 }];
    };

    await assert.rejects(
      fetchTextWithTimeout("https://club.example.com/to-loopback", {
        fetchImpl: redirectingFetch,
        lookupImpl: selectiveLookup,
      }),
      /disallowed non-public IP/i,
    );
    assert.equal(redirectBodyCancelled, true);

    await assert.rejects(
      fetchJsonWithTimeout("https://club.example.com/to-http", {
        fetchImpl: redirectingFetch,
        lookupImpl: selectiveLookup,
      }),
      /Disallowed URL protocol/i,
    );

    await assert.rejects(
      fetchTextWithTimeout("https://club.example.com/to-private-dns", {
        fetchImpl: redirectingFetch,
        lookupImpl: selectiveLookup,
      }),
      /disallowed non-public IP/i,
    );

    assert.deepEqual(requestedUrls, [
      "https://club.example.com/to-loopback",
      "https://club.example.com/to-http",
      "https://club.example.com/to-private-dns",
    ]);
  });

  it("rejects 3xx responses missing a Location header and redirect loops exceeding maxRedirects", async () => {
    const missingLocationFetch: typeof fetch = async () =>
      new Response(null, { status: 302 });

    await assert.rejects(
      fetchTextWithTimeout("https://club.example.com/no-location", {
        fetchImpl: missingLocationFetch,
        lookupImpl: publicLookup,
      }),
      /missing Location header/i,
    );

    let hops = 0;
    const loopFetch: typeof fetch = async () => {
      hops += 1;
      return new Response(null, {
        status: 302,
        headers: { location: `/hop-${hops}` },
      });
    };

    await assert.rejects(
      fetchTextWithTimeout("https://club.example.com/start", {
        maxRedirects: 3,
        fetchImpl: loopFetch,
        lookupImpl: publicLookup,
      }),
      /Too many redirects/i,
    );
    assert.equal(hops, 4); // initial request + 3 redirects; 4th redirect is rejected
  });

  it("follows valid public HTTPS redirects including relative Location headers", async () => {
    const seenUrls: string[] = [];
    const okRedirectFetch: typeof fetch = async (input, init) => {
      const target = String(input);
      seenUrls.push(target);
      assert.equal(init?.redirect, "manual");

      if (target === "https://club.example.com/events") {
        return new Response(null, {
          status: 301,
          headers: { location: "/events/canonical" },
        });
      }
      if (target === "https://club.example.com/events/canonical") {
        return new Response(null, {
          status: 307,
          headers: { location: "https://cdn.example.com/events.json" },
        });
      }
      return new Response(JSON.stringify({ shows: 3 }), {
        status: 200,
        headers: { "content-type": "application/json" },
      });
    };

    const result = await fetchJsonWithTimeout("https://club.example.com/events", {
      fetchImpl: okRedirectFetch,
      lookupImpl: publicLookup,
    });

    assert.deepEqual(result, { shows: 3 });
    assert.deepEqual(seenUrls, [
      "https://club.example.com/events",
      "https://club.example.com/events/canonical",
      "https://cdn.example.com/events.json",
    ]);
  });
});
