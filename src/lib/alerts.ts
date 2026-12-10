// Hosted email signup helpers. The form endpoint comes from the build-time env var
// VITE_ALERT_FORM_ACTION (for example a Buttondown or Kit embed-subscribe URL).
// Empty or invalid values disable every signup form cleanly.

export type AlertTagOptions = {
  comedianId?: string;
  city?: string;
  tripWindow?: string;
};

/** Returns the normalized https:// endpoint URL, or null when missing or invalid. */
export function alertFormAction(raw: string | undefined | null): string | null {
  const value = (raw ?? "").trim();
  if (!value) return null;
  try {
    const parsed = new URL(value);
    if (parsed.protocol !== "https:" || !parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

/** Builds hidden `tag` values for hosted email providers (e.g. Buttondown). */
export function buildAlertTags(options: AlertTagOptions = {}): string[] {
  const tags: string[] = [];
  const comedianId = options.comedianId?.trim();
  const city = options.city?.trim();
  const tripWindow = options.tripWindow?.trim();

  if (comedianId) tags.push(`comedian:${comedianId}`);
  if (city) tags.push(`city:${city}`);
  if (tripWindow) tags.push(`trip:${tripWindow}`);

  if (tags.length === 0) tags.push("weekly-digest");
  return tags;
}
