import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  extractComedyEvents,
  extractModuleBundleUrl,
  formatVerifyReportMarkdown,
  verifyLiveSite,
  type FetchLike,
} from "./verifyLive";

const sampleComedians = [
  { id: "ricky-gervais", name: "Ricky Gervais" },
  { id: "theo-von", name: "Theo Von" },
];

function makeHtmlWithEvents(events: Array<{ name: string; startDate: string }>) {
  const graph = [
    { "@type": "BreadcrumbList", itemListElement: [] },
    ...events.map((e) => ({ "@type": "ComedyEvent", ...e })),
  ];
  const json = JSON.stringify({ "@context": "https://schema.org", "@graph": graph });
  return `<!doctype html><html><head><script type="application/ld+json">${json}</script></head><body></body></html>`;
}

function makeMockFetch(overrides: Record<string, { status: number; body: string }> = {}): FetchLike {
  const routes: Record<string, { status: number; body: string }> = {
    "https://comediantracker.com/": {
      status: 200,
      body: `<!doctype html><html><head><script type="module" crossorigin src="./assets/index-abc123.js"></script></head></html>`,
    },
    "https://comediantracker.com/assets/index-abc123.js": {
      status: 200,
      body: `const k="comedian-tracker:v23";const s=["rg-2027-01-05-guildford"];`,
    },
    "https://comediantracker.com/sitemap.xml": {
      status: 200,
      body: `<?xml version="1.0" encoding="UTF-8"?><urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9"></urlset>`,
    },
    "https://comediantracker.com/comedians/": {
      status: 200,
      body: `<!doctype html><html><body>Comedians</body></html>`,
    },
    "https://comediantracker.com/comedians/ricky-gervais/": {
      status: 200,
      body: makeHtmlWithEvents([
        { name: "Ricky Gervais: Legend", startDate: "2026-12-10T19:30" },
        { name: "Ricky Gervais: Legend", startDate: "2027-01-05" },
      ]),
    },
    "https://comediantracker.com/comedians/theo-von/": {
      status: 200,
      body: makeHtmlWithEvents([]),
    },
    ...overrides,
  };

  return async (url: string) => {
    const entry = routes[url];
    if (!entry) {
      return new Response("Not Found", { status: 404 });
    }
    return new Response(entry.body, { status: entry.status });
  };
}

describe("extractModuleBundleUrl", () => {
  it("extracts and resolves the Vite ./assets/ module script URL", () => {
    const html = `<html><head><script type="module" crossorigin src="./assets/index-CNrX3znk.js"></script></head></html>`;
    assert.equal(
      extractModuleBundleUrl(html, "https://comediantracker.com"),
      "https://comediantracker.com/assets/index-CNrX3znk.js",
    );
  });

  it("returns null when no ./assets/ module script is present", () => {
    assert.equal(extractModuleBundleUrl("<html><body>No scripts</body></html>", "https://comediantracker.com"), null);
  });
});

describe("extractComedyEvents", () => {
  it("extracts ComedyEvent objects from @graph JSON-LD blocks", () => {
    const html = makeHtmlWithEvents([
      { name: "Show A", startDate: "2026-12-15T20:00" },
      { name: "Show B", startDate: "2027-01-10" },
    ]);
    const { events, parseErrors } = extractComedyEvents(html);
    assert.equal(parseErrors.length, 0);
    assert.equal(events.length, 2);
    assert.equal(events[0].startDate, "2026-12-15T20:00");
    assert.equal(events[1].startDate, "2027-01-10");
  });
});

describe("verifyLiveSite", () => {
  it("passes when bundle key, show ID, routes, and ComedyEvent dates are valid", async () => {
    const report = await verifyLiveSite({
      baseUrl: "https://comediantracker.com",
      expectedKey: "comedian-tracker:v23",
      expectedShowIds: ["rg-2027-01-05-guildford"],
      comedians: sampleComedians,
      today: "2026-12-10",
      maxAttempts: 1,
      fetchFn: makeMockFetch(),
      sleepFn: async () => {},
    });

    assert.equal(report.ok, true);
    assert.equal(report.attempts, 1);
    assert.equal(report.matchedShowId, "rg-2027-01-05-guildford");
    assert.equal(report.checkedRoutes, 5);
    assert.equal(report.checkedEvents, 2);
    assert.deepEqual(report.failures, []);
  });

  it("fails when the live bundle does not contain the expected seed key", async () => {
    const report = await verifyLiveSite({
      baseUrl: "https://comediantracker.com",
      expectedKey: "comedian-tracker:v24",
      expectedShowIds: ["rg-2027-01-05-guildford"],
      comedians: sampleComedians,
      today: "2026-12-10",
      maxAttempts: 1,
      fetchFn: makeMockFetch(),
      sleepFn: async () => {},
    });

    assert.equal(report.ok, false);
    assert.ok(report.failures.some((f) => f.check === "bundle-key"));
  });

  it("fails when any ComedyEvent startDate precedes the UTC build date", async () => {
    const report = await verifyLiveSite({
      baseUrl: "https://comediantracker.com",
      expectedKey: "comedian-tracker:v23",
      expectedShowIds: ["rg-2027-01-05-guildford"],
      comedians: sampleComedians,
      today: "2026-12-10",
      maxAttempts: 1,
      fetchFn: makeMockFetch({
        "https://comediantracker.com/comedians/ricky-gervais/": {
          status: 200,
          body: makeHtmlWithEvents([
            { name: "Stale Night", startDate: "2026-12-09T19:30" },
          ]),
        },
      }),
      sleepFn: async () => {},
    });

    assert.equal(report.ok, false);
    assert.ok(report.failures.some((f) => f.check === "event-freshness"));
    const md = formatVerifyReportMarkdown(report, "https://github.com/naghdy/comedian-tracker/actions/runs/1");
    assert.match(md, /event-freshness/);
    assert.match(md, /2026-12-09T19:30/);
  });

  it("fails when a comedian page returns non-200", async () => {
    const report = await verifyLiveSite({
      baseUrl: "https://comediantracker.com",
      expectedKey: "comedian-tracker:v23",
      expectedShowIds: ["rg-2027-01-05-guildford"],
      comedians: sampleComedians,
      today: "2026-12-10",
      maxAttempts: 1,
      fetchFn: makeMockFetch({
        "https://comediantracker.com/comedians/theo-von/": {
          status: 404,
          body: "Not Found",
        },
      }),
      sleepFn: async () => {},
    });

    assert.equal(report.ok, false);
    assert.ok(report.failures.some((f) => f.check === "comedian-page" && f.status === 404));
  });

  it("retries with exponential backoff until CDN propagation finishes", async () => {
    let callsToBundle = 0;
    const delays: number[] = [];
    const baseFetch = makeMockFetch();

    const flakyFetch: FetchLike = async (url, init) => {
      if (url === "https://comediantracker.com/assets/index-abc123.js") {
        callsToBundle += 1;
        if (callsToBundle < 3) {
          return new Response(`const k="comedian-tracker:v22";`, { status: 200 });
        }
      }
      return baseFetch(url, init);
    };

    const report = await verifyLiveSite({
      baseUrl: "https://comediantracker.com",
      expectedKey: "comedian-tracker:v23",
      expectedShowIds: ["rg-2027-01-05-guildford"],
      comedians: sampleComedians,
      today: "2026-12-10",
      maxAttempts: 5,
      initialDelayMs: 100,
      fetchFn: flakyFetch,
      sleepFn: async (ms) => {
        delays.push(ms);
      },
    });

    assert.equal(report.ok, true);
    assert.equal(report.attempts, 3);
    assert.deepEqual(delays, [100, 200]);
  });
});
