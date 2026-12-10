import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { FeatureBundle } from "motion/react";
import { ErrorBoundary } from "../components/ErrorBoundary";
import {
  MAP_LOAD_TIMEOUT_MS,
  loadMotionFeaturesWithFallback,
  registerGmAuthFailure,
  scheduleMapLoadTimeout,
  type GmAuthWindow,
} from "./resilience";

describe("ErrorBoundary", () => {
  it("sets hasError to true in getDerivedStateFromError", () => {
    assert.deepEqual(ErrorBoundary.getDerivedStateFromError(), {
      hasError: true,
    });
  });

  it("renders children normally and renders fallback after an error", () => {
    const boundary = new ErrorBoundary({
      fallback: "fallback-ui",
      children: "child-ui",
    });

    assert.equal(boundary.render(), "child-ui");

    boundary.state = ErrorBoundary.getDerivedStateFromError();
    assert.equal(boundary.render(), "fallback-ui");
  });

  it("invokes onError from componentDidCatch", () => {
    const seen: Error[] = [];
    const originalError = console.error;
    console.error = () => {};
    try {
      const boundary = new ErrorBoundary({
        fallback: "fallback-ui",
        children: "child-ui",
        onError: (err) => seen.push(err),
      });
      const boom = new Error("render boom");
      boundary.componentDidCatch(boom, { componentStack: "" });
      assert.deepEqual(seen, [boom]);
    } finally {
      console.error = originalError;
    }
  });
});

describe("registerGmAuthFailure", () => {
  it("triggers onFailure and cleans up when no prior handler existed", () => {
    const win: GmAuthWindow = {};
    let failed = false;

    const cleanup = registerGmAuthFailure(win, () => {
      failed = true;
    });

    assert.equal(typeof win.gm_authFailure, "function");
    win.gm_authFailure!();
    assert.equal(failed, true);

    cleanup();
    assert.equal(win.gm_authFailure, undefined);
    assert.equal("gm_authFailure" in win, false);
  });

  it("chains and restores a pre-existing window.gm_authFailure handler", () => {
    const calls: string[] = [];
    const existing = () => calls.push("existing");
    const win: GmAuthWindow = { gm_authFailure: existing };

    const cleanup = registerGmAuthFailure(win, () => calls.push("local"));

    assert.notEqual(win.gm_authFailure, existing);
    win.gm_authFailure!();
    assert.deepEqual(calls, ["local", "existing"]);

    cleanup();
    assert.equal(win.gm_authFailure, existing);
  });

  it("does not clobber a newer handler installed after registration", () => {
    const win: GmAuthWindow = {};
    const cleanupFirst = registerGmAuthFailure(win, () => {});
    const later = () => {};
    win.gm_authFailure = later;

    cleanupFirst();
    assert.equal(win.gm_authFailure, later);
  });
});

describe("scheduleMapLoadTimeout", () => {
  it("defaults to a 10-second timeout and marks timedOut when elapsed", () => {
    let scheduledDelay: number | undefined;
    let scheduledCallback: (() => void) | undefined;
    let clearedId: unknown;
    const fakeId = 42 as unknown as ReturnType<typeof setTimeout>;

    let timedOut = false;
    const cancel = scheduleMapLoadTimeout(
      () => {
        timedOut = true;
      },
      undefined,
      {
        setTimeout: ((fn: () => void, ms?: number) => {
          scheduledCallback = fn;
          scheduledDelay = ms;
          return fakeId;
        }) as typeof setTimeout,
        clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
          clearedId = id;
        }) as typeof clearTimeout,
      },
    );

    assert.equal(scheduledDelay, MAP_LOAD_TIMEOUT_MS);
    assert.equal(MAP_LOAD_TIMEOUT_MS, 10_000);
    assert.equal(timedOut, false);

    scheduledCallback!();
    assert.equal(timedOut, true);

    cancel();
    assert.equal(clearedId, fakeId);
  });

  it("cancels the timer on load or unmount before timeout fires", () => {
    let timedOut = false;
    let active = false;
    let scheduledCallback: (() => void) | undefined;

    const cancel = scheduleMapLoadTimeout(
      () => {
        if (active) timedOut = true;
      },
      MAP_LOAD_TIMEOUT_MS,
      {
        setTimeout: ((fn: () => void) => {
          active = true;
          scheduledCallback = fn;
          return 1 as unknown as ReturnType<typeof setTimeout>;
        }) as typeof setTimeout,
        clearTimeout: (() => {
          active = false;
        }) as typeof clearTimeout,
      },
    );

    cancel();
    scheduledCallback!();
    assert.equal(timedOut, false);
  });
});

describe("loadMotionFeaturesWithFallback", () => {
  it("returns the loaded feature bundle on success", async () => {
    const fakeBundle = { renderer: () => null } as unknown as FeatureBundle;
    const result = await loadMotionFeaturesWithFallback(async () => fakeBundle);
    assert.equal(result, fakeBundle);
  });

  it("catches import rejections, logs the error, and resolves to an empty bundle", async () => {
    const logged: Array<{ message: string; error: unknown }> = [];
    const boom = new Error("chunk load failed");

    const result = await loadMotionFeaturesWithFallback(
      async () => {
        throw boom;
      },
      (message, error) => logged.push({ message, error }),
    );

    assert.deepEqual(result, {});
    assert.equal(logged.length, 1);
    assert.equal(logged[0].error, boom);
  });
});
