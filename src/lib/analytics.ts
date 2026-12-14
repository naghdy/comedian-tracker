// Google Analytics 4 (gtag.js). The measurement ID comes from the build-time env var
// VITE_GA_MEASUREMENT_ID (repo Actions secret on Pages). Nothing loads in dev builds or
// when the ID is missing or malformed. The site has no client-side router, so the
// page_view that `gtag('config', ...)` sends on load is the only one needed.

const ID_PATTERN = /^G-[A-Z0-9]+$/;

/** Returns the trimmed ID if it looks like a GA4 measurement ID, otherwise null. */
export function gaMeasurementId(raw: string | undefined | null): string | null {
  const id = (raw ?? "").trim().toUpperCase();
  return ID_PATTERN.test(id) ? id : null;
}

type GtagWindow = Window & { dataLayer?: unknown[]; gtag?: (...args: unknown[]) => void };

export type AlertSignupSource = "trip_checker" | "agenda_empty" | "footer" | "comedian_page";

export type AlertSignupEvent = {
  source: AlertSignupSource;
  comedianId?: string;
  city?: string;
  hasTripWindow?: boolean;
};

/**
 * Tracks a signup form submission in GA4 when `gtag` is available.
 * Never logs the subscriber's email address.
 */
export function trackAlertSignup(
  params: AlertSignupEvent,
  win: Partial<GtagWindow> = typeof window !== "undefined" ? (window as GtagWindow) : {},
): boolean {
  if (typeof win.gtag !== "function") return false;
  const payload: Record<string, string | boolean> = {
    signup_source: params.source,
  };
  if (params.comedianId?.trim()) payload.comedian_id = params.comedianId.trim();
  if (params.city?.trim()) payload.city = params.city.trim();
  if (params.hasTripWindow) payload.has_trip_window = true;
  win.gtag("event", "alert_signup", payload);
  return true;
}

/** Adds the official gtag.js snippet once. Returns true if it was added. */
export function initGoogleAnalytics(raw: string | undefined, enabled: boolean): boolean {
  const id = gaMeasurementId(raw);
  if (!enabled || !id || typeof document === "undefined") return false;
  const w = window as GtagWindow;
  if (w.gtag) return false;

  const script = document.createElement("script");
  script.async = true;
  script.src = `https://www.googletagmanager.com/gtag/js?id=${encodeURIComponent(id)}`;
  document.head.appendChild(script);

  w.dataLayer = w.dataLayer || [];
  w.gtag = function gtag() {
    // gtag.js expects the Arguments object itself, as in Google's snippet.
    // eslint-disable-next-line prefer-rest-params
    w.dataLayer!.push(arguments);
  };
  w.gtag("js", new Date());
  w.gtag("config", id);
  return true;
}
