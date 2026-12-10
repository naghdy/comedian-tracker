import assert from "node:assert/strict";
import { spawn, type ChildProcess } from "node:child_process";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

type Rect = { x: number; y: number; width: number; height: number };

type Measurement = {
  tickets: Rect;
  remove: Rect;
  removeNoTicket: Rect;
  gap: number;
  centerDistance: number;
  focusedRowOverflow: string;
};

type ViewportCase = {
  name: string;
  width: number;
  height: number;
  minGap: number;
};

const VIEWPORTS: ViewportCase[] = [
  { name: "desktop", width: 1280, height: 800, minGap: 6 },
  { name: "tablet", width: 800, height: 900, minGap: 6 },
  { name: "mobile", width: 390, height: 844, minGap: 8 },
];

function findChrome(): string {
  const candidates = [
    process.env.CHROME_BIN,
    "/usr/bin/google-chrome",
    "/usr/bin/chromium",
    "/usr/bin/chromium-browser",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  ].filter((p): p is string => Boolean(p));

  const found = candidates.find((p) => existsSync(p));
  if (!found) {
    throw new Error(
      "Could not find Chrome/Chromium binary. Set CHROME_BIN to the executable path.",
    );
  }
  return found;
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close();
        reject(new Error("Failed to allocate port"));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttp(url: string, timeoutMs = 15_000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Retry until ready
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

class CdpClient {
  private ws: WebSocket;
  private nextId = 1;
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (err: Error) => void }
  >();

  private constructor(ws: WebSocket) {
    this.ws = ws;
    ws.addEventListener("message", (event) => {
      const msg = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: { message: string };
      };
      if (msg.id == null) return;
      const entry = this.pending.get(msg.id);
      if (!entry) return;
      this.pending.delete(msg.id);
      if (msg.error) {
        entry.reject(new Error(msg.error.message));
      } else {
        entry.resolve(msg.result);
      }
    });
  }

  static async connect(wsUrl: string): Promise<CdpClient> {
    const ws = new WebSocket(wsUrl);
    await new Promise<void>((resolve, reject) => {
      ws.addEventListener("open", () => resolve(), { once: true });
      ws.addEventListener("error", () => reject(new Error("WebSocket error")), {
        once: true,
      });
    });
    return new CdpClient(ws);
  }

  send(method: string, params: Record<string, unknown> = {}): Promise<any> {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.ws.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate<T>(expression: string): Promise<T> {
    const res = await this.send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (res.exceptionDetails) {
      throw new Error(
        res.exceptionDetails.exception?.description ??
          res.exceptionDetails.text ??
          "Evaluation failed",
      );
    }
    return res.result?.value as T;
  }

  close(): void {
    this.ws.close();
  }
}

async function run(): Promise<void> {
  const chromeBin = findChrome();
  const appPort = await getFreePort();
  const cdpPort = await getFreePort();
  const profileDir = mkdtempSync(join(tmpdir(), "comedian-tracker-cdp-"));

  let serverProc: ChildProcess | undefined;
  let chromeProc: ChildProcess | undefined;
  let cdp: CdpClient | undefined;

  try {
    serverProc = spawn(
      process.execPath,
      [
        join("node_modules", "vite", "bin", "vite.js"),
        "--port",
        String(appPort),
        "--host",
        "127.0.0.1",
        "--strictPort",
      ],
      { stdio: "ignore" },
    );
    const appUrl = `http://127.0.0.1:${appPort}/`;
    await waitForHttp(appUrl);

    chromeProc = spawn(
      chromeBin,
      [
        "--headless=new",
        "--no-sandbox",
        "--disable-gpu",
        `--remote-debugging-port=${cdpPort}`,
        `--user-data-dir=${profileDir}`,
        "about:blank",
      ],
      { stdio: "ignore" },
    );

    const targetsUrl = `http://127.0.0.1:${cdpPort}/json/list`;
    await waitForHttp(targetsUrl);
    const targets = (await (await fetch(targetsUrl)).json()) as Array<{
      type: string;
      webSocketDebuggerUrl?: string;
    }>;
    const pageTarget = targets.find(
      (t) => t.type === "page" && t.webSocketDebuggerUrl,
    );
    if (!pageTarget?.webSocketDebuggerUrl) {
      throw new Error("No debuggable Chrome page target found");
    }

    cdp = await CdpClient.connect(pageTarget.webSocketDebuggerUrl);
    await cdp.send("Page.enable");
    await cdp.send("Runtime.enable");

    for (const vp of VIEWPORTS) {
      await cdp.send("Emulation.setDeviceMetricsOverride", {
        width: vp.width,
        height: vp.height,
        deviceScaleFactor: 1,
        mobile: vp.width <= 640,
      });

      await cdp.send("Page.navigate", { url: appUrl });

      // Wait for listings to mount and add two user shows (with and without ticketUrl)
      const measurement = await cdp.evaluate<Measurement>(`(async () => {
        const waitFor = async (fn, timeout = 8000) => {
          const end = Date.now() + timeout;
          while (Date.now() < end) {
            const val = fn();
            if (val) return val;
            await new Promise((r) => setTimeout(r, 50));
          }
          throw new Error("Timed out waiting for selector");
        };

        localStorage.clear();
        await waitFor(() => document.querySelector(".listings .row"));

        const setInput = (input, value) => {
          const proto = Object.getPrototypeOf(input);
          const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
          setter?.call(input, value);
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
        };

        const addUserShow = async (title, venue, ticketUrl) => {
          const addBtn = Array.from(document.querySelectorAll("button"))
            .find((b) => b.textContent?.includes("Add a night you know about"));
          if (!addBtn) throw new Error("Add button not found");
          addBtn.click();

          const form = await waitFor(() => document.querySelector(".modal-card"));
          const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
          setInput(form.querySelector('input[name="title"]'), title);
          setInput(form.querySelector('input[name="venue"]'), venue);
          setInput(form.querySelector('input[name="city"]'), "New York");
          setInput(form.querySelector('input[name="country"]'), "United States");
          setInput(form.querySelector('input[name="date"]'), tomorrow);
          if (ticketUrl) {
            setInput(form.querySelector('input[name="ticketUrl"]'), ticketUrl);
          }
          const saveBtn = form.querySelector('button[type="submit"]');
          saveBtn.click();
          await waitFor(() => !document.querySelector(".modal-card"));
        };

        await addUserShow("Late Night Set", "Comedy Cellar", "https://example.com/tickets");
        await addUserShow("Pop-Up Set", "The Stand", "");

        const rowWithTicket = await waitFor(() =>
          Array.from(document.querySelectorAll("li.row"))
            .find((li) => li.textContent?.includes("Comedy Cellar"))
        );
        const rowNoTicket = await waitFor(() =>
          Array.from(document.querySelectorAll("li.row"))
            .find((li) => li.textContent?.includes("The Stand"))
        );

        const ticketsEl = rowWithTicket.querySelector("a.tickets");
        const removeEl = rowWithTicket.querySelector("button.remove");
        const removeNoTicketEl = rowNoTicket.querySelector("button.remove");
        if (!ticketsEl || !removeEl || !removeNoTicketEl) {
          throw new Error("Expected row action elements not found");
        }

        const toRect = (el) => {
          const r = el.getBoundingClientRect();
          return { x: r.x, y: r.y, width: r.width, height: r.height };
        };

        const tickets = toRect(ticketsEl);
        const remove = toRect(removeEl);
        const removeNoTicket = toRect(removeNoTicketEl);
        const gap = remove.y - (tickets.y + tickets.height);
        const centerDistance =
          (remove.y + remove.height / 2) - (tickets.y + tickets.height / 2);

        removeEl.focus();
        const focusedRowOverflow = getComputedStyle(rowWithTicket).overflow;

        return {
          tickets,
          remove,
          removeNoTicket,
          gap,
          centerDistance,
          focusedRowOverflow,
        };
      })()`);

      assert.ok(
        measurement.tickets.width >= 24 && measurement.tickets.height >= 24,
        `${vp.name}: a.tickets must be at least 24x24px, got ${measurement.tickets.width}x${measurement.tickets.height}`,
      );
      assert.ok(
        measurement.remove.width >= 24 && measurement.remove.height >= 24,
        `${vp.name}: button.remove must be at least 24x24px, got ${measurement.remove.width}x${measurement.remove.height}`,
      );
      assert.ok(
        measurement.removeNoTicket.width >= 24 &&
          measurement.removeNoTicket.height >= 24,
        `${vp.name}: button.remove (no ticket link) must be at least 24x24px, got ${measurement.removeNoTicket.width}x${measurement.removeNoTicket.height}`,
      );
      assert.ok(
        measurement.gap >= vp.minGap - 0.1,
        `${vp.name}: vertical gap must be >= ${vp.minGap}px, got ${measurement.gap.toFixed(2)}px`,
      );
      assert.ok(
        measurement.centerDistance >= 24,
        `${vp.name}: center-to-center distance must be >= 24px, got ${measurement.centerDistance.toFixed(2)}px`,
      );
      assert.equal(
        measurement.focusedRowOverflow,
        "visible",
        `${vp.name}: .row should allow focus outlines to render unclipped on :focus-within`,
      );

      console.log(
        `PASS [${vp.name} ${vp.width}x${vp.height}]: a.tickets=${measurement.tickets.width}x${measurement.tickets.height}px, button.remove=${measurement.remove.width}x${measurement.remove.height}px, gap=${measurement.gap.toFixed(1)}px`,
      );
    }
  } finally {
    cdp?.close();
    if (chromeProc && chromeProc.exitCode === null) {
      const exited = new Promise<void>((resolve) =>
        chromeProc!.once("exit", () => resolve()),
      );
      chromeProc.kill();
      await Promise.race([exited, new Promise((r) => setTimeout(r, 2000))]);
    }
    serverProc?.kill();
    try {
      rmSync(profileDir, {
        recursive: true,
        force: true,
        maxRetries: 5,
        retryDelay: 100,
      });
    } catch {
      // Ignore transient ENOTEMPTY if a Chromium helper process is still exiting.
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
