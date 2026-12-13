import type { Show } from "../types";

const REQUIRED_FIELDS = [
  "id",
  "comedianId",
  "title",
  "venue",
  "city",
  "date",
] as const;

export function isShowFileName(fileName: string): boolean {
  return fileName === "shows.json" || fileName.endsWith("-shows.json");
}

export function keyOf(
  show: Pick<Show, "comedianId" | "date" | "venue" | "city">,
): string {
  return [
    show.comedianId,
    show.date,
    (show.venue ?? "").trim().toLowerCase(),
    show.city.trim().toLowerCase(),
  ].join("|");
}

function fallbackKeyOf(
  show: Pick<Show, "comedianId" | "date" | "city">,
): string {
  return [show.comedianId, show.date, show.city.trim().toLowerCase()].join("|");
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function isValidIsoDate(value: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

const SIGNIFICANT_FIELDS = [
  "title",
  "venue",
  "city",
  "region",
  "country",
  "date",
  "time",
  "ticketUrl",
] as const;

function hasSignificantChange(previous: Show, next: Show): boolean {
  return SIGNIFICANT_FIELDS.some(
    (field) => (previous[field] ?? "") !== (next[field] ?? ""),
  );
}

/**
 * Merge incoming Laylo rows against existing rows for the same comedian.
 * Matches by (comedianId, date, venue, city) first, then falls back to
 * (comedianId, date, city) when a venue name changes. Preserves curated
 * id, time, notes, and firstSeenAt from matched existing rows, and only
 * bumps updatedAt when significant show fields change.
 */
export function mergeLayloShows(
  existing: Show[],
  incoming: Show[],
  refreshDate?: string,
): Show[] {
  const byExactKey = new Map<string, Show>();
  const byFallbackKey = new Map<string, Show>();

  for (const show of existing) {
    const exactKey = keyOf(show);
    if (!byExactKey.has(exactKey)) {
      byExactKey.set(exactKey, show);
    }
    const fallbackKey = fallbackKeyOf(show);
    if (!byFallbackKey.has(fallbackKey)) {
      byFallbackKey.set(fallbackKey, show);
    }
  }

  return incoming.map((show) => {
    const matched =
      byExactKey.get(keyOf(show)) ?? byFallbackKey.get(fallbackKeyOf(show));
    if (!matched) {
      if (!isNonEmptyString(refreshDate)) {
        return show;
      }
      return {
        ...show,
        firstSeenAt: isNonEmptyString(show.firstSeenAt)
          ? show.firstSeenAt
          : refreshDate,
        updatedAt: isNonEmptyString(show.updatedAt)
          ? show.updatedAt
          : refreshDate,
      };
    }

    const time = isNonEmptyString(show.time) ? show.time : matched.time;
    const notes = isNonEmptyString(show.notes) ? show.notes : matched.notes;
    const {
      id: _id,
      comedianId,
      title,
      venue,
      city,
      region,
      country,
      date,
      time: _time,
      ticketUrl,
      sample,
      notes: _notes,
      source,
      firstSeenAt: _firstSeenAt,
      updatedAt: _updatedAt,
      ...rest
    } = show;

    const candidate: Show = {
      id: matched.id || show.id,
      comedianId,
      title,
      venue,
      city,
      ...(region !== undefined ? { region } : {}),
      ...(country !== undefined ? { country } : {}),
      date,
      ...(isNonEmptyString(time) ? { time } : {}),
      ...(ticketUrl !== undefined ? { ticketUrl } : {}),
      ...(sample !== undefined ? { sample } : {}),
      ...(isNonEmptyString(notes) ? { notes } : {}),
      ...(source !== undefined ? { source } : {}),
      ...rest,
    };

    const firstSeenAt = isNonEmptyString(matched.firstSeenAt)
      ? matched.firstSeenAt
      : isNonEmptyString(show.firstSeenAt)
        ? show.firstSeenAt
        : isNonEmptyString(refreshDate)
          ? refreshDate
          : undefined;

    const changed = hasSignificantChange(matched, candidate);
    const updatedAt = changed
      ? isNonEmptyString(refreshDate)
        ? refreshDate
        : isNonEmptyString(show.updatedAt)
          ? show.updatedAt
          : matched.updatedAt
      : isNonEmptyString(matched.updatedAt)
        ? matched.updatedAt
        : isNonEmptyString(matched.firstSeenAt)
          ? matched.firstSeenAt
          : isNonEmptyString(show.updatedAt)
            ? show.updatedAt
            : isNonEmptyString(refreshDate)
              ? refreshDate
              : undefined;

    return {
      ...candidate,
      ...(isNonEmptyString(firstSeenAt) ? { firstSeenAt } : {}),
      ...(isNonEmptyString(updatedAt) ? { updatedAt } : {}),
    };
  });
}

export type ValidationResult = {
  ok: boolean;
  errors: string[];
  unknownComedianIds: string[];
  incompleteShowIds: string[];
  invalidDateIds: string[];
  duplicateIds: string[];
  schulzCount: number;
};

export function validateSeedShows(
  shows: Partial<Show>[],
  comedianIds: Iterable<string>,
): ValidationResult {
  const validComedianIds = new Set(comedianIds);
  const seenIds = new Set<string>();
  const duplicateIdSet = new Set<string>();

  const unknownComedianIds: string[] = [];
  const incompleteShowIds: string[] = [];
  const invalidDateIds: string[] = [];
  let schulzCount = 0;

  for (const show of shows) {
    const label = isNonEmptyString(show.id)
      ? show.id
      : `${show.comedianId ?? "unknown"}:${show.date ?? "no-date"}`;

    if (show.comedianId === "andrew-schulz") {
      schulzCount += 1;
    }

    if (
      isNonEmptyString(show.comedianId) &&
      !validComedianIds.has(show.comedianId)
    ) {
      unknownComedianIds.push(label);
    }

    const missingRequired = REQUIRED_FIELDS.some(
      (field) => !isNonEmptyString(show[field]),
    );
    if (missingRequired) {
      incompleteShowIds.push(label);
    }

    if (isNonEmptyString(show.date) && !isValidIsoDate(show.date)) {
      invalidDateIds.push(label);
    }

    if (isNonEmptyString(show.id)) {
      if (seenIds.has(show.id)) {
        duplicateIdSet.add(show.id);
      } else {
        seenIds.add(show.id);
      }
    }
  }

  const duplicateIds = [...duplicateIdSet];
  const errors: string[] = [];

  if (schulzCount === 0) {
    errors.push("Expected at least 1 Andrew Schulz night, found 0.");
  }
  if (unknownComedianIds.length) {
    errors.push(`Unknown comedianId: ${unknownComedianIds.join(", ")}`);
  }
  if (incompleteShowIds.length) {
    errors.push(`Incomplete rows: ${incompleteShowIds.join(", ")}`);
  }
  if (invalidDateIds.length) {
    errors.push(`Invalid YYYY-MM-DD dates: ${invalidDateIds.join(", ")}`);
  }
  if (duplicateIds.length) {
    errors.push(`Duplicate show IDs: ${duplicateIds.join(", ")}`);
  }

  return {
    ok: errors.length === 0,
    errors,
    unknownComedianIds,
    incompleteShowIds,
    invalidDateIds,
    duplicateIds,
    schulzCount,
  };
}
