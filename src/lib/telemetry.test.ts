import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  VISIT_STORAGE_KEY,
  createDebouncedTask,
  initSessionTelemetry,
  normalizeCity,
  recordVisit,
  setSessionTag,
  trackEvent,
  tripWindowDays,
  type TelemetryWindow,
} from "./telemetry";

function fakeStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
  };
}

describe("normalizeCity", () => {
  it("trims, lowercases, and caps at 60 characters", () => {
    assert.equal(normalizeCity("  New York  "), "new york");
    assert.equal(normalizeCity("   "), "");
    assert.equal(normalizeCity("A".repeat(80)).length, 60);
    assert.equal(normalizeCity("A".repeat(80)), "a".repeat(60));
  });
});

describe("tripWindowDays", () => {
  it("computes inclusive day count and handles edge cases", () => {
    assert.equal(tripWindowDays("2026-12-10", "2026-12-10"), 1);
    assert.equal(tripWindowDays("2026-12-10", "2026-12-17"), 8);
    assert.equal(tripWindowDays("2026-12-17", "2026-12-10"), 8);
    assert.equal(tripWindowDays("invalid", "2026-12-10"), 1);
  });
});

describe("trackEvent", () => {
  it("forwards sanitized payloads to both gtag and clarity", () => {
    const gtagCalls: unknown[][] = [];
    const clarityCalls: unknown[][] = [];
    const win: TelemetryWindow = {
      gtag: (...args) => gtagCalls.push(args),
      clarity: (...args) => clarityCalls.push(args),
    };

    trackEvent(
      "city_filter_applied",
      { city: "  Houston  ", result_count: 0, is_zero_result: true },
      win,
    );

    assert.deepEqual(gtagCalls, [
      [
        "event",
        "city_filter_applied",
        { city: "houston", result_count: 0, is_zero_result: true },
      ],
    ]);
    assert.deepEqual(clarityCalls, [["event", "city_filter_applied"]]);
  });

  it("caps long city strings in event payloads", () => {
    const gtagCalls: unknown[][] = [];
    const win: TelemetryWindow = { gtag: (...args) => gtagCalls.push(args) };

    trackEvent(
      "ticket_click",
      { surface: "agenda", comedian_id: "dave-chappelle", city: "X".repeat(90) },
      win,
    );

    const payload = gtagCalls[0][2] as Record<string, unknown>;
    assert.equal(payload.city, "x".repeat(60));
    assert.equal(payload.surface, "agenda");
    assert.equal(payload.comedian_id, "dave-chappelle");
  });

  it("no-ops silently when window, gtag, or clarity is absent", () => {
    assert.doesNotThrow(() => {
      trackEvent("theme_toggle", { theme: "light" }, undefined);
      trackEvent("theme_toggle", { theme: "dark" }, {});
    });
  });

  it("swallows errors thrown by blocked or broken telemetry sinks", () => {
    const win: TelemetryWindow = {
      gtag: () => {
        throw new Error("gtag blocked");
      },
      clarity: () => {
        throw new Error("clarity blocked");
      },
    };
    assert.doesNotThrow(() => {
      trackEvent("agenda_expand", { hidden_count: 10, total_count: 50 }, win);
    });
  });
});

describe("setSessionTag", () => {
  it("calls clarity set with normalized string values", () => {
    const clarityCalls: unknown[][] = [];
    const win: TelemetryWindow = { clarity: (...args) => clarityCalls.push(args) };

    setSessionTag("used_trip_checker", true, win);
    setSessionTag("entry_comedian", "  ricky-gervais ", win);
    setSessionTag("entry_comedian", "   ", win);

    assert.deepEqual(clarityCalls, [
      ["set", "used_trip_checker", "true"],
      ["set", "entry_comedian", "ricky-gervais"],
    ]);
  });

  it("no-ops silently when clarity is absent or throws", () => {
    assert.doesNotThrow(() => {
      setSessionTag("used_map_pin", true, undefined);
      setSessionTag("used_map_pin", true, {});
      setSessionTag("used_map_pin", true, {
        clarity: () => {
          throw new Error("boom");
        },
      });
    });
  });
});

describe("recordVisit & initSessionTelemetry", () => {
  it("classifies first visit vs returning visit under dedicated storage key", () => {
    const storage = fakeStorage();
    assert.equal(recordVisit(storage), "first_visit");
    assert.equal(storage.data.get(VISIT_STORAGE_KEY), JSON.stringify({ count: 1 }));

    assert.equal(recordVisit(storage), "returning_visit");
    assert.equal(storage.data.get(VISIT_STORAGE_KEY), JSON.stringify({ count: 2 }));
  });

  it("recovers gracefully from corrupt or throwing storage", () => {
    const corrupt = fakeStorage({ [VISIT_STORAGE_KEY]: "{not-json" });
    assert.equal(recordVisit(corrupt), "first_visit");
    assert.equal(corrupt.data.get(VISIT_STORAGE_KEY), JSON.stringify({ count: 1 }));

    const throwing = {
      getItem() {
        throw new Error("blocked");
      },
      setItem() {
        throw new Error("blocked");
      },
    };
    assert.equal(recordVisit(throwing), "first_visit");
  });

  it("sets visit_type and optional entry_comedian Clarity tags", () => {
    const clarityCalls: unknown[][] = [];
    const win: TelemetryWindow = { clarity: (...args) => clarityCalls.push(args) };
    const storage = fakeStorage();

    assert.equal(
      initSessionTelemetry({ entryComedian: "jeff-arcuri", win, storage }),
      "first_visit",
    );
    assert.equal(initSessionTelemetry({ win, storage }), "returning_visit");

    assert.deepEqual(clarityCalls, [
      ["set", "visit_type", "first_visit"],
      ["set", "entry_comedian", "jeff-arcuri"],
      ["set", "visit_type", "returning_visit"],
    ]);
  });
});

describe("createDebouncedTask", () => {
  it("coalesces rapid updates into a single trailing call", async () => {
    const seen: string[] = [];
    const task = createDebouncedTask<string>((val) => seen.push(val), 25);

    task.schedule("h");
    task.schedule("ho");
    task.schedule("houston");
    assert.deepEqual(seen, []);

    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(seen, ["houston"]);
  });

  it("cancels pending execution when cleared", async () => {
    const seen: string[] = [];
    const task = createDebouncedTask<string>((val) => seen.push(val), 25);

    task.schedule("austin");
    task.cancel();

    await new Promise((resolve) => setTimeout(resolve, 60));
    assert.deepEqual(seen, []);
  });
});
