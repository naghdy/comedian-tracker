import assert from "node:assert/strict";
import { describe, it } from "node:test";
import venuePagesData from "../../data/venue-pages.json";
import type { Comedian, Show } from "../types";
import {
  AUDIT_ISSUE_MARKER,
  collectAuditTargets,
  detectStaleVenueTargets,
  formatAuditIssueBody,
  formatAuditMarkdown,
  hasActionableIssues,
  isHardcodedEventPath,
  probeTarget,
  probeTargetsWithThrottling,
  runLinkAudit,
  type VenuePageEntry,
} from "./linkAudit";
import { SEED_COMEDIANS, SEED_SHOWS, SHOW_SEED_BUNDLES, type NamedShowSeedBundle } from "./seedData";

function makeShow(overrides: Partial<Show> = {}): Show {
  return {
    id: "show-1",
    comedianId: "comic-a",
    title: "Comic A Live",
    venue: "Comedy Club",
    city: "Austin",
    date: "2027-02-15",
    ticketUrl: "https://tickets.example.com/show-1",
    source: "listed",
    ...overrides,
  };
}

function makeComedian(overrides: Partial<Comedian> = {}): Comedian {
  return {
    id: "comic-a",
    name: "Comic A",
    color: "#ffffff",
    tourUrl: "https://comica.example.com/tour",
    ...overrides,
  };
}

function makeResponse(
  status: number,
  {
    headers = {},
    body = "",
  }: { headers?: Record<string, string>; body?: string } = {},
): Response {
  return new Response(body, { status, headers });
}

describe("collectAuditTargets", () => {
  const comedians: Comedian[] = [
    makeComedian({ id: "comic-a", name: "Comic A", tourUrl: "https://comica.example.com/tour" }),
    makeComedian({ id: "comic-b", name: "Comic B", tourUrl: "https://comicb.example.com/" }),
  ];

  const bundles: NamedShowSeedBundle[] = [
    {
      file: "data/shows.json",
      bundle: {
        shows: [
          makeShow({
            id: "past-1",
            comedianId: "comic-a",
            date: "2026-12-10",
            ticketUrl: "https://tickets.example.com/past",
          }),
          makeShow({
            id: "upcoming-1",
            comedianId: "comic-a",
            date: "2026-12-13",
            ticketUrl: "https://tickets.example.com/shared",
          }),
          makeShow({
            id: "upcoming-2",
            comedianId: "comic-a",
            date: "2026-12-14",
            ticketUrl: "  HTTPS://Tickets.Example.COM/shared  ",
          }),
        ],
      },
    },
    {
      file: "data/comic-b-shows.json",
      bundle: {
        shows: [
          makeShow({
            id: "bad-url",
            comedianId: "comic-b",
            date: "2027-01-05",
            ticketUrl: "javascript:alert(1)",
          }),
        ],
      },
    },
  ];

  const venuePages: VenuePageEntry[] = [
    {
      comedianId: "comic-a",
      url: "https://tickets.example.com/shared",
      title: "Comic A",
      venue: "Comedy Club",
      city: "Austin",
    },
    {
      comedianId: "comic-b",
      url: "https://club.example.org/events/999",
      title: "Comic B",
      venue: "Laugh Factory",
      city: "Chicago",
    },
  ];

  it("collects upcoming ticketUrls, all tourUrls, and all venue pages while deduplicating normalized URLs", () => {
    const targets = collectAuditTargets({
      showBundles: bundles,
      comedians,
      venuePages,
      today: "2026-12-13",
    });

    // Past show URL must be excluded
    assert.equal(
      targets.some((t) => t.rawUrl.includes("/past")),
      false,
    );

    // Shared normalized URL merges both upcoming shows AND the matching venue-pages entry
    const shared = targets.find((t) => t.normalizedUrl === "https://tickets.example.com/shared");
    assert.ok(shared);
    assert.equal(shared.host, "tickets.example.com");
    assert.equal(shared.sources.length, 3);
    assert.deepEqual(
      shared.sources.map((s) => s.scope),
      ["tickets", "tickets", "venues"],
    );
    assert.deepEqual(
      shared.sources.filter((s) => s.showId).map((s) => s.showId),
      ["upcoming-1", "upcoming-2"],
    );

    // Invalid URL is preserved with normalizedUrl = undefined
    const invalid = targets.find((t) => t.rawUrl === "javascript:alert(1)");
    assert.ok(invalid);
    assert.equal(invalid.normalizedUrl, undefined);
    assert.equal(invalid.sources[0].file, "data/comic-b-shows.json");

    // Total unique targets: shared, bad-url, comica tour, comicb tour, club venue = 5
    assert.equal(targets.length, 5);
  });

  it("supports filtering by scope (tickets, tours, venues)", () => {
    const ticketsOnly = collectAuditTargets({
      showBundles: bundles,
      comedians,
      venuePages,
      today: "2026-12-13",
      scopes: ["tickets"],
    });
    assert.equal(ticketsOnly.length, 2);
    assert.ok(ticketsOnly.every((t) => t.sources.every((s) => s.scope === "tickets")));

    const toursOnly = collectAuditTargets({
      showBundles: bundles,
      comedians,
      venuePages,
      today: "2026-12-13",
      scopes: ["tours"],
    });
    assert.equal(toursOnly.length, 2);
    assert.ok(toursOnly.every((t) => t.sources.every((s) => s.scope === "tours")));

    const venuesOnly = collectAuditTargets({
      showBundles: bundles,
      comedians,
      venuePages,
      today: "2026-12-13",
      scopes: ["venues"],
    });
    assert.equal(venuesOnly.length, 2);
    assert.ok(venuesOnly.every((t) => t.sources.every((s) => s.scope === "venues")));
  });
});

describe("probeTarget status classification and fallback", () => {
  const baseTarget = (url: string, normalizedUrl?: string) => ({
    rawUrl: url,
    normalizedUrl: normalizedUrl ?? url,
    host: normalizedUrl === undefined ? new URL(url).hostname : undefined,
    sources: [
      {
        scope: "tickets" as const,
        file: "data/shows.json",
        comedianId: "comic-a",
        comedianName: "Comic A",
        showId: "show-1",
      },
    ],
  });

  const noopSleep = async () => {};

  it("flags malformed or non-HTTP URLs as hard_failure before any network call", async () => {
    let called = false;
    const result = await probeTarget(
      {
        rawUrl: "javascript:alert(1)",
        normalizedUrl: undefined,
        sources: [],
      },
      {
        fetchImpl: async () => {
          called = true;
          return makeResponse(200);
        },
        sleep: noopSleep,
      },
    );
    assert.equal(called, false);
    assert.equal(result.bucket, "hard_failure");
    assert.match(result.reason, /Invalid or non-HTTP/i);
  });

  it("classifies 200 as ok", async () => {
    const result = await probeTarget(baseTarget("https://example.com/ok"), {
      fetchImpl: async (_url, init) => {
        assert.equal(init?.method, "HEAD");
        return makeResponse(200);
      },
      sleep: noopSleep,
    });
    assert.equal(result.bucket, "ok");
    assert.equal(result.status, 200);
    assert.equal(result.method, "HEAD");
    assert.equal(result.redirectCount, 0);
  });

  it("follows 301 redirects to 200 and classifies as ok", async () => {
    const calls: string[] = [];
    const result = await probeTarget(baseTarget("https://example.com/old"), {
      fetchImpl: async (url) => {
        const href = String(url);
        calls.push(href);
        if (href === "https://example.com/old") {
          return makeResponse(301, { headers: { location: "/new-page" } });
        }
        return makeResponse(200);
      },
      sleep: noopSleep,
    });
    assert.equal(result.bucket, "ok");
    assert.equal(result.status, 200);
    assert.equal(result.redirectCount, 1);
    assert.equal(result.finalUrl, "https://example.com/new-page");
    assert.deepEqual(calls, ["https://example.com/old", "https://example.com/new-page"]);
  });

  it("classifies 403 and 429 as bot_blocked without retrying", async () => {
    for (const status of [403, 429]) {
      let attempts = 0;
      const result = await probeTarget(baseTarget(`https://ticketmaster.com/e/${status}`), {
        fetchImpl: async () => {
          attempts += 1;
          return makeResponse(status);
        },
        sleep: noopSleep,
      });
      assert.equal(result.bucket, "bot_blocked");
      assert.equal(result.status, status);
      assert.equal(attempts, 1);
    }
  });

  it("classifies 404 and 410 as hard_failure without retrying", async () => {
    for (const status of [404, 410]) {
      let attempts = 0;
      const result = await probeTarget(baseTarget(`https://example.com/dead/${status}`), {
        fetchImpl: async () => {
          attempts += 1;
          return makeResponse(status);
        },
        sleep: noopSleep,
      });
      assert.equal(result.bucket, "hard_failure");
      assert.equal(result.status, status);
      assert.equal(attempts, 1);
    }
  });

  it("falls back from HEAD to GET on 405 and 501", async () => {
    for (const fallbackStatus of [405, 501]) {
      const methods: string[] = [];
      const result = await probeTarget(baseTarget(`https://example.com/fallback/${fallbackStatus}`), {
        fetchImpl: async (_url, init) => {
          methods.push(init?.method ?? "GET");
          if (init?.method === "HEAD") {
            return makeResponse(fallbackStatus);
          }
          return makeResponse(200);
        },
        sleep: noopSleep,
      });
      assert.deepEqual(methods, ["HEAD", "GET"]);
      assert.equal(result.bucket, "ok");
      assert.equal(result.status, 200);
      assert.equal(result.method, "GET");
    }
  });

  it("classifies Cloudflare bot-challenge 503 responses as bot_blocked", async () => {
    const result = await probeTarget(baseTarget("https://protected.example.com/shows"), {
      fetchImpl: async () =>
        makeResponse(503, { headers: { "cf-mitigated": "challenge" } }),
      sleep: noopSleep,
    });
    assert.equal(result.bucket, "bot_blocked");
    assert.equal(result.status, 503);
  });

  it("retries transient 500 and network errors before classifying as hard_failure", async () => {
    let serverAttempts = 0;
    const res500 = await probeTarget(baseTarget("https://example.com/err"), {
      fetchImpl: async () => {
        serverAttempts += 1;
        return makeResponse(500);
      },
      maxRetries: 1,
      retryDelayMs: 0,
      sleep: noopSleep,
    });
    assert.equal(serverAttempts, 2);
    assert.equal(res500.bucket, "hard_failure");
    assert.equal(res500.status, 500);

    let netAttempts = 0;
    const resNet = await probeTarget(baseTarget("https://nonexistent.invalid/show"), {
      fetchImpl: async () => {
        netAttempts += 1;
        const err = new TypeError("fetch failed") as TypeError & {
          cause?: { code: string; message: string };
        };
        err.cause = { code: "ENOTFOUND", message: "getaddrinfo ENOTFOUND nonexistent.invalid" };
        throw err;
      },
      maxRetries: 1,
      retryDelayMs: 0,
      sleep: noopSleep,
    });
    assert.equal(netAttempts, 2);
    assert.equal(resNet.bucket, "hard_failure");
    assert.match(resNet.reason, /ENOTFOUND/);
  });

  it("detects redirect loops and max redirect overflow as hard_failure", async () => {
    const loopRes = await probeTarget(baseTarget("https://example.com/a"), {
      fetchImpl: async (url) => {
        const next = String(url).endsWith("/a") ? "https://example.com/b" : "https://example.com/a";
        return makeResponse(302, { headers: { location: next } });
      },
      sleep: noopSleep,
    });
    assert.equal(loopRes.bucket, "hard_failure");
    assert.match(loopRes.reason, /Redirect loop/i);

    let step = 0;
    const overflowRes = await probeTarget(baseTarget("https://example.com/r0"), {
      fetchImpl: async () => {
        step += 1;
        return makeResponse(302, { headers: { location: `https://example.com/r${step}` } });
      },
      maxRedirects: 2,
      sleep: noopSleep,
    });
    assert.equal(overflowRes.bucket, "hard_failure");
    assert.match(overflowRes.reason, /Too many redirects/i);
  });
});

describe("probeTargetsWithThrottling", () => {
  it("enforces per-domain concurrency and polite delays between requests to the same host", async () => {
    let virtualNow = 1000;
    const sleepCalls: number[] = [];
    const inFlightByHost = new Map<string, number>();
    const peakByHost = new Map<string, number>();
    const startTimesByHost = new Map<string, number[]>();

    const targets = [
      { rawUrl: "https://link.seated.com/1", normalizedUrl: "https://link.seated.com/1", host: "link.seated.com", sources: [] },
      { rawUrl: "https://link.seated.com/2", normalizedUrl: "https://link.seated.com/2", host: "link.seated.com", sources: [] },
      { rawUrl: "https://link.seated.com/3", normalizedUrl: "https://link.seated.com/3", host: "link.seated.com", sources: [] },
      { rawUrl: "https://other.example.com/1", normalizedUrl: "https://other.example.com/1", host: "other.example.com", sources: [] },
    ];

    const results = await probeTargetsWithThrottling(targets, {
      globalConcurrency: 4,
      perDomainConcurrency: 1,
      perDomainDelayMs: 250,
      now: () => virtualNow,
      sleep: async (ms) => {
        sleepCalls.push(ms);
        virtualNow += ms;
      },
      fetchImpl: async (url) => {
        const host = new URL(String(url)).hostname;
        const current = (inFlightByHost.get(host) ?? 0) + 1;
        inFlightByHost.set(host, current);
        peakByHost.set(host, Math.max(peakByHost.get(host) ?? 0, current));
        const times = startTimesByHost.get(host) ?? [];
        times.push(virtualNow);
        startTimesByHost.set(host, times);

        // Yield to microtask queue so concurrent workers overlap if not limited.
        await Promise.resolve();
        virtualNow += 10;
        inFlightByHost.set(host, (inFlightByHost.get(host) ?? 1) - 1);
        return makeResponse(200);
      },
    });

    assert.equal(results.length, 4);
    assert.ok(results.every((r) => r.bucket === "ok"));
    assert.equal(peakByHost.get("link.seated.com"), 1);

    const seatedStarts = startTimesByHost.get("link.seated.com") ?? [];
    assert.equal(seatedStarts.length, 3);
    assert.ok(seatedStarts[1] - seatedStarts[0] >= 250);
    assert.ok(seatedStarts[2] - seatedStarts[1] >= 250);
    assert.ok(sleepCalls.length >= 2);
  });
});

describe("detectStaleVenueTargets", () => {
  it("flags venue-pages entries with zero upcoming shows and notes hardcoded /events/<id> paths", () => {
    const comedians = [makeComedian({ id: "comic-a", name: "Comic A" })];
    const shows = [
      makeShow({
        id: "past-club",
        comedianId: "comic-a",
        venue: "Stress Factory",
        city: "New Brunswick",
        date: "2026-09-12",
        ticketUrl: "https://newbrunswick.stressfactory.com/events/142216",
      }),
      makeShow({
        id: "future-club",
        comedianId: "comic-a",
        venue: "Goodnights Comedy Club",
        city: "Raleigh",
        date: "2027-01-08",
        ticketUrl: "https://www.goodnightscomedy.com/events/142206",
      }),
    ];
    const venuePages: VenuePageEntry[] = [
      {
        comedianId: "comic-a",
        url: "https://newbrunswick.stressfactory.com/events/142216",
        title: "Comic A",
        venue: "Stress Factory",
        city: "New Brunswick",
      },
      {
        comedianId: "comic-a",
        url: "https://www.goodnightscomedy.com/events/142206",
        title: "Comic A",
        venue: "Goodnights Comedy Club",
        city: "Raleigh",
      },
      {
        comedianId: "comic-a",
        url: "https://improvtx.com/houston/comic/comic+a/",
        title: "Comic A",
        venue: "Houston Improv",
        city: "Houston",
      },
    ];

    const stale = detectStaleVenueTargets({
      venuePages,
      shows,
      comedians,
      today: "2026-12-13",
    });

    assert.equal(stale.length, 2);
    assert.equal(stale[0].venue, "Stress Factory");
    assert.equal(stale[0].isHardcodedEventPath, true);
    assert.equal(stale[0].latestShowDate, "2026-09-12");
    assert.match(stale[0].reason, /\/events\/<id>/);

    assert.equal(stale[1].venue, "Houston Improv");
    assert.equal(stale[1].isHardcodedEventPath, false);
    assert.equal(stale[1].matchedShowCount, 0);
  });

  it("identifies hardcoded /events/<id> paths accurately", () => {
    assert.equal(isHardcodedEventPath("https://www.improvftl.com/events/134911"), true);
    assert.equal(isHardcodedEventPath("https://www.improvftl.com/events/134911?ref=1"), true);
    assert.equal(isHardcodedEventPath("https://improvtx.com/houston/comic/andrew+schulz/"), false);
  });

  it("audits all committed data/venue-pages.json entries against SEED_SHOWS", () => {
    const stale = detectStaleVenueTargets({
      venuePages: venuePagesData as VenuePageEntry[],
      shows: SEED_SHOWS,
      comedians: SEED_COMEDIANS,
      today: "2026-12-11",
    });
    assert.equal(venuePagesData.length, 10);
    assert.equal(stale.length, 9);
    assert.equal(
      stale.some((t) => t.url.includes("goodnightscomedy.com/events/142206")),
      false,
    );
  });
});

describe("runLinkAudit and report formatting", () => {
  it("treats bot-blocked-only runs as non-actionable and formats Markdown + issue body", async () => {
    const report = await runLinkAudit({
      showBundles: [
        {
          file: "data/shows.json",
          bundle: {
            shows: [
              makeShow({
                id: "s1",
                date: "2027-02-01",
                ticketUrl: "https://www.ticketmaster.com/event/1",
              }),
            ],
          },
        },
      ],
      comedians: [makeComedian({ tourUrl: "https://ok.example.com/tour" })],
      venuePages: [],
      today: "2026-12-13",
      perDomainDelayMs: 0,
      sleep: async () => {},
      fetchImpl: async (url) => {
        if (String(url).includes("ticketmaster.com")) {
          return makeResponse(403);
        }
        return makeResponse(200);
      },
    });

    assert.equal(report.summary.totalUrls, 2);
    assert.equal(report.summary.ok, 1);
    assert.equal(report.summary.bot_blocked, 1);
    assert.equal(report.summary.hard_failure, 0);
    assert.equal(report.summary.stale_target, 0);
    assert.equal(hasActionableIssues(report), false);

    const md = formatAuditMarkdown(report);
    assert.match(md, /## Hard Failures \(0\)/);
    assert.match(md, /## Bot-Blocked Hosts \(Informational, 1\)/);
    assert.match(md, /www\.ticketmaster\.com/);

    const issueBody = formatAuditIssueBody(report, "https://github.com/naghdy/comedian-tracker/actions/runs/1");
    assert.ok(issueBody.startsWith(AUDIT_ISSUE_MARKER));
    assert.match(issueBody, /actions\/runs\/1/);
  });

  it("collects all 9 committed show bundles, all 14 tourUrls, and all 10 venue-pages entries", () => {
    assert.equal(SHOW_SEED_BUNDLES.length, 9);
    assert.equal(SEED_COMEDIANS.length, 14);
    const targets = collectAuditTargets({
      showBundles: SHOW_SEED_BUNDLES,
      comedians: SEED_COMEDIANS,
      venuePages: venuePagesData as VenuePageEntry[],
      today: "2026-12-11",
    });
    assert.ok(targets.length >= 300);
  });
});
