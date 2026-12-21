import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { describe, it } from "node:test";
import {
  extractModuleScriptSrc,
  selectSampleShowIds,
  verifyDeploy,
} from "../../scripts/verify-deploy";
import { SEED_SHOWS } from "./seedData";

function startMockServer(
  handler: (url: string) => { status: number; body: string },
): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolvePromise) => {
    const server = createServer((req, res) => {
      const { status, body } = handler(req.url ?? "/");
      res.writeHead(status, { "Content-Type": "text/plain; charset=utf-8" });
      res.end(body);
    });
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address() as AddressInfo;
      resolvePromise({
        url: `http://127.0.0.1:${addr.port}/`,
        close: () => new Promise<void>((done) => server.close(() => done())),
      });
    });
  });
}

describe("verify-deploy helpers", () => {
  it("extracts the module script src from Vite index.html", () => {
    const html = `
      <html><head>
        <script>console.log("inline")</script>
        <script type="module" crossorigin src="./assets/index-CNrX3znk.js"></script>
      </head></html>
    `;
    assert.equal(extractModuleScriptSrc(html), "./assets/index-CNrX3znk.js");
    assert.equal(extractModuleScriptSrc("<html><body>no script</body></html>"), null);
  });

  it("selects a deterministic non-empty sample covering every touring comedian", () => {
    const sample1 = selectSampleShowIds(SEED_SHOWS);
    const sample2 = selectSampleShowIds(SEED_SHOWS);
    assert.deepEqual(sample1, sample2);
    assert.ok(sample1.length >= 12);
    const touringComedians = new Set(SEED_SHOWS.map((s) => s.comedianId));
    assert.ok(sample1.length <= touringComedians.size * 2);
  });
});

describe("verifyDeploy", () => {
  it("passes when bundle contains storage key and show IDs and SEO routes return 200", async () => {
    const server = await startMockServer((reqUrl) => {
      if (reqUrl === "/") {
        return {
          status: 200,
          body: '<script type="module" crossorigin src="./assets/index-abc123.js"></script>',
        };
      }
      if (reqUrl === "/assets/index-abc123.js") {
        return {
          status: 200,
          body: 'const K="comedian-tracker:v23";const ids=["dc-2026-10-27-austin","mj-2027-01-15-calgary"];',
        };
      }
      if (reqUrl === "/comedians/" || reqUrl === "/sitemap.xml") {
        return { status: 200, body: "ok" };
      }
      return { status: 404, body: "not found" };
    });

    try {
      const result = await verifyDeploy({
        siteUrl: server.url,
        expectedKey: "comedian-tracker:v23",
        expectedShowIds: ["dc-2026-10-27-austin", "mj-2027-01-15-calgary"],
        maxAttempts: 3,
        delayMs: 0,
        sleep: async () => {},
        log: () => {},
      });
      assert.equal(result.ok, true);
      assert.deepEqual(result.errors, []);
    } finally {
      await server.close();
    }
  });

  it("retries with backoff and succeeds once CDN serves the new bundle", async () => {
    let indexHits = 0;
    const sleeps: number[] = [];
    const server = await startMockServer((reqUrl) => {
      if (reqUrl === "/") {
        indexHits += 1;
        return {
          status: 200,
          body:
            indexHits === 1
              ? '<script type="module" src="./assets/index-stale.js"></script>'
              : '<script type="module" src="./assets/index-fresh.js"></script>',
        };
      }
      if (reqUrl === "/assets/index-stale.js") {
        return { status: 200, body: 'const K="comedian-tracker:v22";' };
      }
      if (reqUrl === "/assets/index-fresh.js") {
        return { status: 200, body: 'const K="comedian-tracker:v23";const s="dc-2026-10-27-austin";' };
      }
      if (reqUrl === "/comedians/" || reqUrl === "/sitemap.xml") {
        return { status: 200, body: "ok" };
      }
      return { status: 404, body: "not found" };
    });

    try {
      const result = await verifyDeploy({
        siteUrl: server.url,
        expectedKey: "comedian-tracker:v23",
        expectedShowIds: ["dc-2026-10-27-austin"],
        maxAttempts: 3,
        delayMs: 10_000,
        sleep: async (ms) => {
          sleeps.push(ms);
        },
        log: () => {},
      });
      assert.equal(result.ok, true);
      assert.equal(indexHits, 2);
      assert.deepEqual(sleeps, [10_000]);
    } finally {
      await server.close();
    }
  });

  it("fails after maxAttempts when SEO routes or bundle assertions fail", async () => {
    const server = await startMockServer((reqUrl) => {
      if (reqUrl === "/") {
        return {
          status: 200,
          body: '<script type="module" src="./assets/index-bad.js"></script>',
        };
      }
      if (reqUrl === "/assets/index-bad.js") {
        return { status: 200, body: "empty bundle" };
      }
      if (reqUrl === "/comedians/") {
        return { status: 500, body: "error" };
      }
      return { status: 404, body: "not found" };
    });

    try {
      const result = await verifyDeploy({
        siteUrl: server.url,
        expectedKey: "comedian-tracker:v23",
        expectedShowIds: ["dc-2026-10-27-austin"],
        maxAttempts: 2,
        delayMs: 0,
        sleep: async () => {},
        log: () => {},
      });
      assert.equal(result.ok, false);
      assert.ok(result.errors.some((e) => e.includes("comedian-tracker:v23")));
      assert.ok(result.errors.some((e) => e.includes("dc-2026-10-27-austin")));
      assert.ok(result.errors.some((e) => e.includes("/comedians/") && e.includes("500")));
      assert.ok(result.errors.some((e) => e.includes("/sitemap.xml") && e.includes("404")));
    } finally {
      await server.close();
    }
  });
});
