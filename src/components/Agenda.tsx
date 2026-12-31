import { useEffect, useRef, useState } from "react";
import { AnimatePresence } from "motion/react";
import * as m from "motion/react-m";
import type { Comedian, Show } from "../types";
import { dayParts, foldIndex, groupByDay, groupByMonth } from "../lib/display";
import { subscriptionLinks } from "../lib/feeds";
import type { CanonicalCity } from "../lib/geo";
import {
  createDebouncedTask,
  normalizeCity,
  setSessionTag,
  trackEvent,
} from "../lib/telemetry";
import { ShowRow } from "./ShowRow";
import { CityCombobox } from "./CityCombobox";

type Props = {
  shows: Show[];
  /** Nights the city suggestions come from: the comedian filter, but not the city one. */
  cityPool: Show[];
  comedians: Comedian[];
  selectedComedian: Comedian | null;
  selectedComedianCount: number;
  selectedCity: CanonicalCity | null;
  hasCustomFilter: boolean;
  onDownloadFiltered: () => void;
  today: string;
  cityFilter: string;
  onCityFilter: (value: string) => void;
  /** True when a comedian, city, or saved filter is picked: a short list shows in full. */
  filtered: boolean;
  onClearFilters: () => void;
  copied: boolean;
  onCopyLink: () => void;
  onRemove: (id: string) => void;
  /** Upcoming seed show IDs added since the visitor's prior session. */
  newShowIds?: ReadonlySet<string>;
  savedIds: Set<string>;
  savedCount: number;
  savedOnly: boolean;
  onToggleSavedOnly: () => void;
  onToggleSave: (id: string) => void;
  onExportSaved: () => void;
  /** Changes whenever the visible set is re-filtered, so the list can ease in. */
  filterKey: string;
};

/** Unfiltered, the list opens on this many nights (rounded up to a whole day). */
const FIRST_FOLD = 40;

export function Agenda({
  shows,
  cityPool,
  comedians,
  selectedComedian,
  selectedComedianCount,
  selectedCity,
  hasCustomFilter,
  onDownloadFiltered,
  today,
  cityFilter,
  onCityFilter,
  filtered,
  onClearFilters,
  copied,
  onCopyLink,
  onRemove,
  newShowIds,
  savedIds,
  savedCount,
  savedOnly,
  onToggleSavedOnly,
  onToggleSave,
  onExportSaved,
  filterKey,
}: Props) {
  const byId = Object.fromEntries(comedians.map((c) => [c.id, c]));
  const subLinks = subscriptionLinks({
    comedian: selectedComedian,
    city: selectedCity,
  });
  const emptyFeedScopeLabel =
    subLinks.scope === "city"
      ? `Weekly updates for ${subLinks.label}${selectedComedianCount > 0 ? " (all comedians)" : ""}:`
      : subLinks.scope === "comedian"
        ? `Weekly updates for ${subLinks.label}${cityFilter.trim() ? " (all cities)" : ""}:`
        : "Weekly updates for all comedians:";
  const [expanded, setExpanded] = useState(false);
  const cut = filtered || expanded ? shows.length : foldIndex(shows, FIRST_FOLD);
  const listed = shows.slice(0, cut);
  const hidden = shows.length - cut;
  const months = groupByMonth(listed);
  const canExportSaved = savedOnly ? shows.length > 0 : savedCount > 0;
  // The first paint shows the list as-is; only later filter changes ease in,
  // so the page never waits on the animation code to become readable.
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
  }, []);

  const lastCityEvent = useRef<string>("");
  const debouncedCityTrack = useRef(
    createDebouncedTask<{ city: string; resultCount: number }>(({ city, resultCount }) => {
      const normalized = normalizeCity(city);
      if (!normalized) return;
      const sig = `${normalized}|${resultCount}`;
      if (lastCityEvent.current === sig) return;
      lastCityEvent.current = sig;
      const isZeroResult = resultCount === 0;
      trackEvent("city_filter_applied", {
        city: normalized,
        result_count: resultCount,
        is_zero_result: isZeroResult,
      });
      setSessionTag("used_city_filter", true);
      if (isZeroResult) {
        setSessionTag("has_zero_result_search", true);
      }
    }, 500),
  );

  useEffect(() => {
    const trimmed = cityFilter.trim();
    if (!trimmed) {
      debouncedCityTrack.current.cancel();
      lastCityEvent.current = "";
      return;
    }
    debouncedCityTrack.current.schedule({ city: trimmed, resultCount: shows.length });
  }, [cityFilter, shows.length]);

  useEffect(() => {
    const task = debouncedCityTrack.current;
    return () => task.cancel();
  }, []);

  return (
    <section className="section listings" id="listings" aria-labelledby="listings-title">
      <header className="section-head">
        <h2 id="listings-title">Listings</h2>
        <div className="listings-controls">
          <button
            type="button"
            className={`saved-toggle${savedOnly ? " is-active" : ""}`}
            onClick={onToggleSavedOnly}
            aria-pressed={savedOnly}
          >
            Saved ({savedCount})
          </button>
          <CityCombobox
            className="field city-filter"
            shows={cityPool}
            comedians={comedians}
            value={cityFilter}
            onChange={onCityFilter}
            label="Filter by city"
            hideLabel
            type="search"
            placeholder="Filter by city"
          />
        </div>
      </header>
      <p className="section-meta" aria-live="polite">
        {savedOnly
          ? `${shows.length} saved ${shows.length === 1 ? "night" : "nights"}`
          : `${shows.length} ${shows.length === 1 ? "night" : "nights"}`}
        {canExportSaved ? (
          <>
            {" "}
            ·{" "}
            <button type="button" className="text-btn accent-btn" onClick={onExportSaved}>
              Export saved (.ics)
            </button>
          </>
        ) : null}
        {hasCustomFilter && !savedOnly && shows.length > 0 ? (
          <>
            {" "}
            ·{" "}
            <button type="button" className="text-btn accent-btn" onClick={onDownloadFiltered}>
              Download filtered .ics
            </button>
          </>
        ) : null}
        {filtered ? (
          <>
            {" "}
            ·{" "}
            <button type="button" className="text-btn" onClick={onCopyLink}>
              {copied ? "Copied" : "Copy link"}
            </button>
            {" "}
            ·{" "}
            <button type="button" className="text-btn" onClick={onClearFilters}>
              {savedOnly ? "Show all" : "clear filters"}
            </button>
          </>
        ) : null}
      </p>

      <m.div
        key={filterKey}
        initial={mounted.current ? { opacity: 0 } : false}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.2 }}
      >
        {months.length === 0 ? (
          <p className="empty">
            {savedOnly
              ? savedCount === 0
                ? "You haven’t saved any upcoming nights yet. Click Save on any show to build your list."
                : "None of your saved nights match those filters."
              : cityFilter.trim()
                ? `Nobody on the list is playing ${cityFilter.trim()} yet.`
                : "Nothing matches those filters."}{" "}
            <button type="button" className="text-btn" onClick={onClearFilters}>
              {savedOnly ? "Show all" : "Clear filters"}
            </button>
            {" · "}
            {emptyFeedScopeLabel}{" "}
            <a className="subscribe-link" href={subLinks.webcalUrl}>
              Subscribe to calendar
            </a>
            {" · "}
            <a className="subscribe-link" href={subLinks.atomHref}>
              Atom feed
            </a>
          </p>
        ) : (
          months.map((month) => (
            <div key={month.key} className="month">
              <h3 className="month-label">
                {month.label.replace(/ \d{4}$/, "")} <span>{month.label.slice(-4)}</span>
              </h3>
              {groupByDay(month.shows).map((day) => {
                const { day: num, weekday } = dayParts(day.date);
                const isToday = day.date === today;
                return (
                  <div key={day.date} className={`day${isToday ? " is-today" : ""}`}>
                    <p className="day-date">
                      <span className="day-weekday">{isToday ? "Tonight" : weekday}</span>
                      <span className="day-num">{num}</span>
                    </p>
                    <ol className="rows">
                      <AnimatePresence initial={false}>
                        {day.shows.map((show) => (
                          <ShowRow
                            key={show.id}
                            show={show}
                            comedian={byId[show.comedianId]}
                            isNew={Boolean(newShowIds?.has(show.id))}
                            saved={savedIds.has(show.id)}
                            onToggleSave={onToggleSave}
                            onRemove={onRemove}
                            surface="agenda"
                          />
                        ))}
                      </AnimatePresence>
                    </ol>
                  </div>
                );
              })}
            </div>
          ))
        )}
        {hidden > 0 ? (
          <p className="more">
            <button
              type="button"
              className="btn btn-quiet"
              onClick={() => {
                trackEvent("agenda_expand", {
                  hidden_count: hidden,
                  total_count: shows.length,
                });
                setExpanded(true);
              }}
            >
              Show the other {hidden} nights
            </button>
          </p>
        ) : null}
      </m.div>
    </section>
  );
}
