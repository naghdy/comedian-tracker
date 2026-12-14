import rawManifest from "../../data/tour-sources.json";

export type MergeMode = "replace" | "merge";

export type HtmlExtractorId =
  | "mark-gagnon"
  | "chris-delia"
  | "mo-amer"
  | "aaron-chen"
  | "jimmy-o-yang"
  | "andrew-santino"
  | "theo-von";

export type LayloSourceEntry = {
  type: "laylo";
  name: string;
  dropId: string;
  url: string;
  mode?: MergeMode;
};

export type SeatedSourceEntry = {
  type: "seated";
  artistId: string;
  url: string;
  title: string;
  titleByYear?: Record<string, string>;
  /** Optional fixed UTC offset in minutes by IANA timezone (e.g. -420 for UTC-7). */
  timezoneOffsets?: Record<string, number>;
  /** Optional city override keyed by exact venue name (e.g. River Cree -> Edmonton). */
  cityOverrides?: Record<string, string>;
  mode?: MergeMode;
};

export type TicketmasterSourceEntry = {
  type: "ticketmaster";
  keyword: string;
  attractionId?: string;
  aliases?: string[];
  mode?: MergeMode;
};

export type SeatGeekSourceEntry = {
  type: "seatgeek";
  query: string;
  aliases?: string[];
  mode?: MergeMode;
};

export type HtmlSourceEntry = {
  type: "html";
  url: string;
  extractor: HtmlExtractorId;
  title: string;
  country?: string;
  requiresExplicitYear?: boolean;
  mode?: MergeMode;
};

export type VenuePageConfig = {
  url: string;
  title: string;
  venue: string;
  city: string;
  region: string;
  country: string;
};

export type VenuePagesSourceEntry = {
  type: "venue-pages";
  pages: VenuePageConfig[];
  mode?: MergeMode;
};

export type ManualSourceEntry = {
  type: "manual";
  url: string;
  reason: string;
};

export type TourSourceEntry =
  | LayloSourceEntry
  | SeatedSourceEntry
  | TicketmasterSourceEntry
  | SeatGeekSourceEntry
  | HtmlSourceEntry
  | VenuePagesSourceEntry
  | ManualSourceEntry;

export type ComedianTourSource = {
  comedianId: string;
  seedFile: string;
  idPrefix: string;
  sources: TourSourceEntry[];
};

export type TourSourcesManifest = {
  comedians: ComedianTourSource[];
};

export const TOUR_SOURCES = rawManifest as TourSourcesManifest;

export type LayloDropRef = {
  comedianId: string;
  name: string;
  dropId: string;
  url: string;
};

export function getLayloDrops(manifest: TourSourcesManifest = TOUR_SOURCES): LayloDropRef[] {
  const drops: LayloDropRef[] = [];
  for (const entry of manifest.comedians) {
    for (const source of entry.sources) {
      if (source.type === "laylo") {
        drops.push({
          comedianId: entry.comedianId,
          name: source.name,
          dropId: source.dropId,
          url: source.url,
        });
      }
    }
  }
  return drops;
}
