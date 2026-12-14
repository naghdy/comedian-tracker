import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Comedian, Show } from "../types";
import {
  auditLinks,
  classifyHttpStatus,
  classifyNetworkError,
  collectAuditTargets,
  formatAuditReportMarkdown,
  type FetchLike,
} from "./linkAudit";

describe("classifyHttpStatus", () => {
  it("classifies 2xx/3xx as ok, 202/403/429 as bot_blocked, and 404/410/5xx as hard_failure", () => {
    assert.equal(classifyHttpStatus(200), "ok");
    assert.equal(classifyHttpStatus(204), "ok");
    assert.equal(classifyHttpStatus(301), "ok");
    assert.equal(classifyHttpStatus(302), "ok");

    assert.equal(classifyHttpStatus(202), "bot_blocked");
    assert.equal(classifyHttpStatus(403), "bot_blocked");
    assert.equal(classifyHttpStatus(429), "bot_blocked");

    assert.equal(classifyHttpStatus(404), "hard_failure");
    assert.equal(classifyHttpStatus(410), "hard_failure");
    assert.equal(classifyHttpStatus(500), "hard_failure");
    assert.equal(classifyHttpStatus(502), "hard_failure");
    assert.equal(classifyHttpStatus(503), "hard_failure");
  });
});

describe("classifyNetworkError", () => {
  it("classifies WAF socket resets as bot_blocked", () => {
    const resetErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" }),
    });
    assert.equal(classifyNetworkError(resetErr).classification, "bot_blocked");

    const undiciSocketErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("other side closed"), { code: "UND_ERR_SOCKET" }),
    });
    assert.equal(classifyNetworkError(undiciSocketErr).classification, "bot_blocked");
  });

  it("classifies DNS, timeout, and TLS errors as hard_failure", () => {
    const dnsErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("getaddrinfo ENOTFOUND dead.example"), { code: "ENOTFOUND" }),
    });
    assert.equal(classifyNetworkError(dnsErr).classification, "hard_failure");

    const timeoutErr = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    assert.equal(classifyNetworkError(timeoutErr).classification, "hard_failure");

    const tlsErr = new TypeError("fetch failed", {
      cause: Object.assign(new Error("certificate has expired"), { code: "CERT_HAS_EXPIRED" }),
    });
    assert.equal(classifyNetworkError(tlsErr).classification, "hard_failure");
  });
});

describe("collectAuditTargets", () => {
  it("collects all tourUrl values and unique upcoming non-sample ticketUrl values", () => {
    const comedians: Comedian[] = [
      { id: "a", name: "Comedian A", color: "#fff", tourUrl: "https://tour.example/a" },
      { id: "b", name: "Comedian B", color: "#000", tourUrl: "https://tour.example/b" },
    ];
    const shows: Show[] = [
      { id: "s1", comedianId: "a", title: "A", venue: "V", city: "NYC", date: "2026-12-01", ticketUrl: "https://tickets.example/past" },
      { id: "s2", comedianId: "a", title: "A", venue: "V", city: "NYC", date: "2026-12-10", ticketUrl: "https://tickets.example/shared" },
      { id: "s3", comedianId: "a", title: "A", venue: "V", city: "NYC", date: "2026-12-11", ticketUrl: "https://tickets.example/shared" },
      { id: "s4", comedianId: "b", title: "B", venue: "V", city: "LA", date: "2026-12-12", sample: true, ticketUrl: "https://tickets.example/sample" },
    ];

    const targets = collectAuditTargets(comedians, shows, "2026-12-10");
    assert.deepEqual(
      targets.map((t) => t.url),
      ["https://tour.example/a", "https://tour.example/b", "https://tickets.example/shared"],
    );
    assert.equal(targets[2].sources.length, 2);
  });
});

describe("auditLinks", () => {
  it("separates ok, bot_blocked, and hard_failure results and enforces per-domain concurrency", async () => {
    let activeForSameDomain = 0;
    let maxActiveForSameDomain = 0;

    const mockFetch: FetchLike = async (url: string) => {
      const host = new URL(url).hostname;
      if (host === "same.example") {
        activeForSameDomain += 1;
        maxActiveForSameDomain = Math.max(maxActiveForSameDomain, activeForSameDomain);
        await new Promise((r) => setTimeout(r, 15));
        activeForSameDomain -= 1;
      }
      if (url.endsWith("/ok")) return new Response("", { status: 200 });
      if (url.endsWith("/waf")) return new Response("", { status: 403 });
      if (url.endsWith("/challenge")) return new Response("", { status: 202 });
      if (url.endsWith("/dead")) return new Response("", { status: 404 });
      throw new TypeError("fetch failed", {
        cause: Object.assign(new Error("getaddrinfo ENOTFOUND nope.example"), { code: "ENOTFOUND" }),
      });
    };

    const targets = [
      { url: "https://same.example/ok", hostname: "same.example", sources: ["A"] },
      { url: "https://same.example/waf", hostname: "same.example", sources: ["B"] },
      { url: "https://other.example/challenge", hostname: "other.example", sources: ["C"] },
      { url: "https://other.example/dead", hostname: "other.example", sources: ["D"] },
      { url: "https://nope.example/dns", hostname: "nope.example", sources: ["E"] },
    ];

    const report = await auditLinks(targets, {
      today: "2026-12-10",
      perDomainConcurrency: 1,
      globalConcurrency: 4,
      perDomainDelayMs: 0,
      fetchFn: mockFetch,
      sleepFn: async () => {},
    });

    assert.equal(maxActiveForSameDomain, 1);
    assert.equal(report.okCount, 1);
    assert.equal(report.botBlockedCount, 2);
    assert.equal(report.hardFailureCount, 2);

    const md = formatAuditReportMarkdown(report, "https://github.com/naghdy/comedian-tracker/actions/runs/99");
    assert.match(md, /https:\/\/other\.example\/dead/);
    assert.match(md, /HTTP 404/);
    assert.match(md, /ENOTFOUND/);
    assert.doesNotMatch(md, /https:\/\/same\.example\/waf/);
  });
});
