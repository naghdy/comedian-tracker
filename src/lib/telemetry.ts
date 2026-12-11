// Typed dual-sink telemetry for GA4 (window.gtag) and Microsoft Clarity (window.clarity).
// All calls no-op silently when gtag or clarity is undefined (dev builds, unit tests,
// or ad-blockers) and never throw or block navigation.

export const VISIT_STORAGE_KEY = "comedian-tracker:visit";
const MAX_CITY_LENGTH = 60;

export type TicketSurface = "agenda" | "trip_checker" | "map_popup" | "seo_page";
export type VisitType = "first_visit" | "returning_visit";

export type TelemetryEventMap = {
  comedian_filter_toggle: {
    comedian_id: string;
    selected: boolean;
    selected_count: number;
  };
  filter_clear: {
    source: "roster" | "agenda";
    had_comedian_filter: boolean;
    had_city_filter: boolean;
  };
  city_filter_applied: {
    city: string;
    result_count: number;
    is_zero_result: boolean;
  };
  agenda_expand: {
    hidden_count: number;
    total_count: number;
  };
  trip_search: {
    city: string;
    window_days: number;
    result_count: number;
    is_zero_result: boolean;
  };
  map_pin_click: {
    comedian_id: string;
    city: string;
  };
  map_load_error: {
    reason: "missing_api_key" | "load_error";
  };
  ticket_click: {
    surface: TicketSurface;
    comedian_id: string;
    city: string;
  };
  user_show_saved: {
    comedian_id: string;
    is_pinned_city: boolean;
  };
  theme_toggle: {
    theme: "dark" | "light";
  };
  seo_to_map_click: {
    comedian_id: string;
  };
};

export type TelemetryEventName = keyof TelemetryEventMap;

export type SessionTagKey =
  | "visit_type"
  | "used_city_filter"
  | "used_trip_checker"
  | "used_map_pin"
  | "has_zero_result_search"
  | "entry_comedian";

export type TelemetryWindow = {
  gtag?: (...args: unknown[]) => void;
  clarity?: (...args: unknown[]) => void;
};

type StorageLike = Pick<Storage, "getItem" | "setItem">;

/** Trims, lowercases, and caps city strings to prevent high-cardinality noise. */
export function normalizeCity(raw: string): string {
  return raw.trim().toLowerCase().slice(0, MAX_CITY_LENGTH);
}

/** Inclusive day count for a YYYY-MM-DD range (minimum 1). */
export function tripWindowDays(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (!Number.isFinite(s) || !Number.isFinite(e)) return 1;
  const days = Math.round(Math.abs(e - s) / 86_400_000) + 1;
  return Math.max(1, days);
}

function defaultWindow(): TelemetryWindow | undefined {
  return typeof window === "undefined" ? undefined : (window as unknown as TelemetryWindow);
}

function sanitizeParams(params: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined) continue;
    if (key === "city" && typeof value === "string") {
      out[key] = normalizeCity(value);
    } else if (
      typeof value === "string" ||
      typeof value === "number" ||
      typeof value === "boolean"
    ) {
      out[key] = value;
    }
  }
  return out;
}

/** Sends a typed event to GA4 and Clarity when present; no-ops otherwise. */
export function trackEvent<K extends TelemetryEventName>(
  name: K,
  params: TelemetryEventMap[K],
  win: TelemetryWindow | undefined = defaultWindow(),
): void {
  if (!win) return;
  const payload = sanitizeParams(params as Record<string, unknown>);
  if (typeof win.gtag === "function") {
    try {
      win.gtag("event", name, payload);
    } catch {
      /* ignore blocked or broken analytics */
    }
  }
  if (typeof win.clarity === "function") {
    try {
      win.clarity("event", name);
    } catch {
      /* ignore blocked or broken clarity */
    }
  }
}

/** Sets a Clarity custom session tag (`clarity("set", key, value)`) when available. */
export function setSessionTag(
  key: SessionTagKey,
  value: string | boolean,
  win: TelemetryWindow | undefined = defaultWindow(),
): void {
  if (!win || typeof win.clarity !== "function") return;
  const normalized = typeof value === "boolean" ? String(value) : value.trim();
  if (!normalized) return;
  try {
    win.clarity("set", key, normalized);
  } catch {
    /* ignore blocked or broken clarity */
  }
}

/**
 * Increments a non-PII visit counter under a dedicated localStorage key and
 * returns whether this is a first or returning visit.
 */
export function recordVisit(storage?: StorageLike): VisitType {
  let store = storage;
  if (!store) {
    try {
      store = typeof localStorage === "undefined" ? undefined : localStorage;
    } catch {
      return "first_visit";
    }
  }
  if (!store) return "first_visit";

  let count = 0;
  try {
    const raw = store.getItem(VISIT_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as { count?: unknown };
      if (typeof parsed.count === "number" && Number.isFinite(parsed.count) && parsed.count >= 0) {
        count = Math.floor(parsed.count);
      }
    }
  } catch {
    count = 0;
  }

  const next = count + 1;
  try {
    store.setItem(VISIT_STORAGE_KEY, JSON.stringify({ count: next }));
  } catch {
    /* ignore private mode / quota errors */
  }

  return next > 1 ? "returning_visit" : "first_visit";
}

let sessionInitialized = false;

/** Records visit status and initial Clarity session tags once per page load. */
export function initSessionTelemetry(
  opts: { entryComedian?: string; win?: TelemetryWindow; storage?: StorageLike } = {},
): VisitType | null {
  if (sessionInitialized && !opts.win && !opts.storage) return null;
  if (!opts.win && !opts.storage) sessionInitialized = true;

  const visitType = recordVisit(opts.storage);
  setSessionTag("visit_type", visitType, opts.win);
  if (opts.entryComedian) {
    setSessionTag("entry_comedian", opts.entryComedian, opts.win);
  }
  return visitType;
}

export type DebouncedTask<T> = {
  schedule: (value: T) => void;
  cancel: () => void;
};

/** Debounces a callback so rapid typing emits a single telemetry event. */
export function createDebouncedTask<T>(
  fn: (value: T) => void,
  delayMs = 500,
): DebouncedTask<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  return {
    schedule(value: T) {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = undefined;
        fn(value);
      }, delayMs);
    },
    cancel() {
      if (timer !== undefined) {
        clearTimeout(timer);
        timer = undefined;
      }
    },
  };
}
