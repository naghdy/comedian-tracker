import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LazyMotion, MotionConfig } from "motion/react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Roster } from "./components/Roster";
import { SubscribeStrip } from "./components/SubscribeStrip";
import { TripChecker } from "./components/TripChecker";
import { MapFallback, ShowMap } from "./components/ShowMap";
import { Agenda } from "./components/Agenda";
import { ShowForm } from "./components/ShowForm";
import { formatCheckedDate } from "./lib/display";
import { restoreFocus } from "./lib/focus";
import { loadMotionFeaturesWithFallback } from "./lib/resilience";
import { advanceSeenShows, newSeedShowIds, useTrackerState } from "./lib/storage";
import {
  applyTheme,
  persistTheme,
  readTheme,
  type Theme,
} from "./lib/theme";
import { formatRange } from "./lib/display";
import { findCity } from "./lib/geo";
import {
  filterShows,
  slugify,
  sortChronological,
  todayISO,
  tripMatches,
  upcomingShows,
} from "./lib/filters";
import { downloadIcs, formatShowsIcs } from "./lib/calendar";
import {
  MAX_SHARED_SAVED_IDS,
  buildSearchFromViewState,
  emptyViewState,
  loadInitialViewState,
  parseViewStateFromSearch,
  syncViewStateToUrl,
  writeStoredViewState,
  type ViewState,
  type ViewStateSource,
} from "./lib/viewState";
import { CATALOG_LAST_CHECKED, SEED_COMEDIANS, SEED_SHOWS } from "./lib/seedData";
import { citiesByNights } from "./lib/seo";
import { initSessionTelemetry, trackEvent } from "./lib/telemetry";
import type { Show, TripQuery } from "./types";

const PAGED_IDS = new Set(SEED_COMEDIANS.map((c) => c.id));
const CITY_SYNC_DEBOUNCE_MS = 250;

const loadMotionFeatures = () =>
  loadMotionFeaturesWithFallback(() =>
    import("./lib/motionFeatures").then((mod) => mod.default),
  );

function copyTextToClipboard(text: string): Promise<boolean> {
  if (typeof navigator !== "undefined" && navigator.clipboard?.writeText) {
    return navigator.clipboard
      .writeText(text)
      .then(() => true)
      .catch(() => fallbackCopyText(text));
  }
  return Promise.resolve(fallbackCopyText(text));
}

function fallbackCopyText(text: string): boolean {
  if (typeof document === "undefined") return false;
  try {
    const area = document.createElement("textarea");
    area.value = text;
    area.setAttribute("readonly", "");
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand("copy");
    document.body.removeChild(area);
    return ok;
  } catch {
    return false;
  }
}

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
}

export default function App() {
  const [state, setState] = useTrackerState();
  const validComedianIds = useMemo(
    () => new Set(state.comedians.map((c) => c.id)),
    [state.comedians],
  );
  const [theme, setTheme] = useState<Theme>(() =>
    typeof window === "undefined" ? "dark" : readTheme(),
  );
  // Past nights stay in storage but are hidden everywhere: map, agenda,
  // trip checker and roster counts all start from today.
  const today = todayISO();

  const upcoming = useMemo(
    () => upcomingShows(state.shows, today),
    [state.shows, today],
  );

  const validCatalogShowIds = useMemo(
    () =>
      new Set(
        upcoming
          .filter((show) => show.source !== "user")
          .map((show) => show.id),
      ),
    [upcoming],
  );

  const [initialLoad] = useState(() =>
    loadInitialViewState({
      search: typeof window === "undefined" ? "" : window.location.search,
      validIds: validComedianIds,
      today,
      validShowIds: validCatalogShowIds,
    }),
  );

  const [selectedIds, setSelectedIds] = useState<string[]>(initialLoad.state.selectedIds);
  const [cityFilter, setCityFilter] = useState(initialLoad.state.cityFilter);
  const [savedOnly, setSavedOnly] = useState(false);
  const [sharedShowIds, setSharedShowIds] = useState<string[] | null>(() =>
    initialLoad.state.savedShowIds?.length ? initialLoad.state.savedShowIds : null,
  );
  const [justNew, setJustNew] = useState(false);
  const [trip, setTrip] = useState<TripQuery | null>(initialLoad.state.trip);
  const [viewSource, setViewSource] = useState<ViewStateSource>(initialLoad.source);
  const [savedInBrowser, setSavedInBrowser] = useState(initialLoad.source === "storage");
  const [restored, setRestored] = useState(
    initialLoad.source === "storage" || initialLoad.source === "url",
  );
  const [copied, setCopied] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [footerSubscribeOpen, setFooterSubscribeOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHintVisible, setInstallHintVisible] = useState(false);
  const appRef = useRef<HTMLDivElement>(null);
  const addShowTriggerRef = useRef<HTMLButtonElement>(null);

  const userEditedRef = useRef(false);
  const cityTimerRef = useRef<number | null>(null);
  const copyTimerRef = useRef<number | null>(null);
  const latestViewRef = useRef<ViewState>({
    selectedIds,
    cityFilter,
    trip,
    ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
  });
  latestViewRef.current = {
    selectedIds,
    cityFilter,
    trip,
    ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
  };

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

  // When state is restored from localStorage, sync it into the URL right away
  // so `window.location.href` is immediately shareable and any pruned expired
  // trips are also cleaned up in storage. Shared URLs do not overwrite storage
  // until the visitor edits a filter.
  useEffect(() => {
    initSessionTelemetry({
      entryComedian:
        initialLoad.source === "url" ? initialLoad.state.selectedIds[0] : undefined,
    });
    if (initialLoad.source === "storage") {
      syncViewStateToUrl(initialLoad.state);
      setSavedInBrowser(writeStoredViewState(initialLoad.state));
    }
    return () => {
      if (cityTimerRef.current !== null) window.clearTimeout(cityTimerRef.current);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
    };
  }, [initialLoad]);

  const commitViewState = useCallback(
    (next: ViewState, opts?: { debounce?: boolean }) => {
      if (cityTimerRef.current !== null) {
        window.clearTimeout(cityTimerRef.current);
        cityTimerRef.current = null;
      }
      userEditedRef.current = true;
      setRestored(false);

      const apply = () => {
        syncViewStateToUrl(next);
        const saved = writeStoredViewState(next);
        setSavedInBrowser(saved);
        setViewSource(saved ? "storage" : "default");
      };

      if (opts?.debounce && typeof window !== "undefined") {
        cityTimerRef.current = window.setTimeout(() => {
          cityTimerRef.current = null;
          apply();
        }, CITY_SYNC_DEBOUNCE_MS);
      } else {
        apply();
      }
    },
    [],
  );

  useEffect(() => {
    function onBeforeInstallPrompt(event: Event) {
      event.preventDefault();
      setInstallPrompt(event as BeforeInstallPromptEvent);
    }
    window.addEventListener("beforeinstallprompt", onBeforeInstallPrompt);
    return () => window.removeEventListener("beforeinstallprompt", onBeforeInstallPrompt);
  }, []);

  async function handleInstall() {
    if (installPrompt) {
      await installPrompt.prompt();
      const choice = await installPrompt.userChoice;
      if (choice.outcome === "accepted") {
        setInstallPrompt(null);
        setInstallHintVisible(false);
      }
      return;
    }
    setInstallHintVisible((visible) => !visible);
  }

  useEffect(() => {
    const app = appRef.current;
    if (!formOpen || !app) return;

    const siblings = Array.from(app.children).filter(
      (child): child is HTMLElement =>
        child instanceof HTMLElement && child.getAttribute("role") !== "dialog",
    );
    for (const el of siblings) {
      el.inert = true;
    }

    return () => {
      for (const el of siblings) {
        el.inert = false;
      }
      restoreFocus(addShowTriggerRef.current);
    };
  }, [formOpen]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    function handlePopState() {
      const parsed =
        parseViewStateFromSearch(
          window.location.search,
          validComedianIds,
          today,
          validCatalogShowIds,
        ) ?? emptyViewState();
      setSelectedIds(parsed.selectedIds);
      setCityFilter(parsed.cityFilter);
      setTrip(parsed.trip);
      setSharedShowIds(parsed.savedShowIds?.length ? parsed.savedShowIds : null);
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [validComedianIds, validCatalogShowIds, today]);

  const showCounts = useMemo(() => {
    const counts: Record<string, number> = {};
    for (const show of upcoming) {
      counts[show.comedianId] = (counts[show.comedianId] ?? 0) + 1;
    }
    return counts;
  }, [upcoming]);

  const totalCities = useMemo(
    () => new Set(upcoming.map((show) => show.city.trim().toLowerCase())).size,
    [upcoming],
  );

  const newShowIds = useMemo(
    () => newSeedShowIds(state, today),
    [state, today],
  );
  const newShowIdSet = useMemo(() => new Set(newShowIds), [newShowIds]);
  const showingNewOnly = justNew && newShowIds.length > 0;

  const topCities = useMemo(
    () =>
      citiesByNights(SEED_SHOWS, SEED_COMEDIANS, today)
        .filter((city) => city.indexed)
        .slice(0, 12),
    [today],
  );

  const comedianIds = selectedIds.length ? selectedIds : undefined;
  const selectedComedian = useMemo(
    () =>
      selectedIds.length === 1
        ? state.comedians.find((c) => c.id === selectedIds[0]) ?? null
        : null,
    [selectedIds, state.comedians],
  );

  const savedIds = useMemo(
    () => new Set(state.savedShowIds),
    [state.savedShowIds],
  );

  const savedUpcoming = useMemo(
    () => sortChronological(upcoming.filter((show) => savedIds.has(show.id))),
    [upcoming, savedIds],
  );

  const sharedIdSet = useMemo(
    () => new Set(sharedShowIds ?? []),
    [sharedShowIds],
  );

  const sharedUpcoming = useMemo(
    () =>
      sharedShowIds && sharedShowIds.length > 0
        ? sortChronological(upcoming.filter((show) => sharedIdSet.has(show.id)))
        : [],
    [upcoming, sharedShowIds, sharedIdSet],
  );

  const viewingShared = sharedUpcoming.length > 0;

  const comediansById = useMemo(
    () => Object.fromEntries(state.comedians.map((c) => [c.id, c])),
    [state.comedians],
  );

  const basePool = viewingShared
    ? sharedUpcoming
    : savedOnly
      ? savedUpcoming
      : upcoming;

  // What the dates' city box suggests from: every filter but the city itself.
  const activePool = useMemo(
    () =>
      showingNewOnly
        ? basePool.filter((show) => newShowIdSet.has(show.id))
        : basePool,
    [basePool, showingNewOnly, newShowIdSet],
  );

  const cityPool = useMemo(
    () => filterShows(activePool, { comedianIds }),
    [activePool, comedianIds],
  );

  const visibleShows = useMemo(
    () =>
      sortChronological(filterShows(cityPool, { city: cityFilter || undefined })),
    [cityPool, cityFilter],
  );

  const tripPool = useMemo(
    () => filterShows(upcoming, { comedianIds }),
    [upcoming, comedianIds],
  );

  const tripHits = useMemo(() => {
    if (!trip) return [];
    return sortChronological(tripMatches(tripPool, trip));
  }, [tripPool, trip]);

  function toggleComedian(id: string) {
    const selected = !selectedIds.includes(id);
    const nextIds = selected
      ? [...selectedIds, id]
      : selectedIds.filter((x) => x !== id);
    trackEvent("comedian_filter_toggle", {
      comedian_id: id,
      selected,
      selected_count: nextIds.length,
    });
    setSelectedIds(nextIds);
    commitViewState({
      selectedIds: nextIds,
      cityFilter,
      trip,
      ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
    });
  }

  function clearComedians() {
    trackEvent("filter_clear", {
      source: "roster",
      had_comedian_filter: selectedIds.length > 0,
      had_city_filter: cityFilter.trim() !== "",
    });
    setSelectedIds([]);
    commitViewState({
      selectedIds: [],
      cityFilter,
      trip,
      ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
    });
  }

  function handleCityFilter(value: string) {
    setCityFilter(value);
    commitViewState(
      {
        selectedIds,
        cityFilter: value,
        trip,
        ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
      },
      { debounce: true },
    );
  }

  function handleTripSearch(nextTrip: TripQuery) {
    setTrip(nextTrip);
    commitViewState({
      selectedIds,
      cityFilter,
      trip: nextTrip,
      ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
    });
  }

  function clearTrip() {
    setTrip(null);
    commitViewState({
      selectedIds,
      cityFilter,
      trip: null,
      ...(sharedShowIds?.length ? { savedShowIds: sharedShowIds } : {}),
    });
  }

  function addShow(show: Omit<Show, "id">) {
    const id = `${show.comedianId}-${show.date}-${slugify(show.city)}-${Date.now()}`;
    setState((prev) => ({
      ...prev,
      shows: [...prev.shows, { ...show, id }],
    }));
    setFormOpen(false);
  }

  function removeShow(id: string) {
    setState((prev) => ({
      ...prev,
      shows: prev.shows.filter((s) => s.id !== id),
      savedShowIds: prev.savedShowIds.filter((savedId) => savedId !== id),
    }));
  }

  function toggleSaved(id: string) {
    setState((prev) => {
      const exists = prev.savedShowIds.includes(id);
      return {
        ...prev,
        savedShowIds: exists
          ? prev.savedShowIds.filter((savedId) => savedId !== id)
          : [...prev.savedShowIds, id],
      };
    });
  }

  function exportSaved() {
    const target = viewingShared || savedOnly ? visibleShows : savedUpcoming;
    if (target.length === 0) return;
    const ics = formatShowsIcs(target, comediansById, {
      calName: "Comedian Tracker — Saved Shows",
    });
    downloadIcs("comedian-tracker-saved.ics", ics);
  }

  function openSaved() {
    setSharedShowIds(null);
    setSavedOnly(true);
    setJustNew(false);
    setSelectedIds([]);
    setCityFilter("");
    commitViewState({ selectedIds: [], cityFilter: "", trip });
  }

  function handleToggleSavedOnly() {
    if (viewingShared) {
      setSharedShowIds(null);
      setSavedOnly(true);
      commitViewState({ selectedIds, cityFilter, trip });
      return;
    }
    setSavedOnly((current) => !current);
  }

  function saveAllShared() {
    if (!viewingShared) return;
    const idsToAdd = sharedUpcoming.map((show) => show.id);
    setState((prev) => {
      const existing = new Set(prev.savedShowIds);
      const merged = [...prev.savedShowIds];
      for (const id of idsToAdd) {
        if (!existing.has(id)) {
          existing.add(id);
          merged.push(id);
        }
      }
      return { ...prev, savedShowIds: merged };
    });
    setSharedShowIds(null);
    setSavedOnly(true);
    commitViewState({ selectedIds, cityFilter, trip });
  }

  function dismissShared() {
    setSharedShowIds(null);
    commitViewState({ selectedIds, cityFilter, trip });
  }

  const filterKey = `${viewingShared ? `shared:${sharedShowIds?.join(",") ?? ""}` : savedOnly ? "saved" : "all"}|${selectedIds.join(",")}|${cityFilter.trim().toLowerCase()}|${showingNewOnly ? "new" : "all"}`;
  const filtered =
    viewingShared ||
    savedOnly ||
    selectedIds.length > 0 ||
    cityFilter.trim() !== "" ||
    showingNewOnly;
  const addedByVisitor = state.shows.some((show) => show.source === "user");

  function clearFilters() {
    trackEvent("filter_clear", {
      source: "agenda",
      had_comedian_filter: selectedIds.length > 0,
      had_city_filter: cityFilter.trim() !== "",
    });
    setSharedShowIds(null);
    setSavedOnly(false);
    setSelectedIds([]);
    setCityFilter("");
    setJustNew(false);
    commitViewState({ selectedIds: [], cityFilter: "", trip });
  }

  function markSeen() {
    setJustNew(false);
    setState((prev) => advanceSeenShows(prev, today));
  }

  function handleCopyLink() {
    if (typeof window === "undefined") return;
    if (cityTimerRef.current !== null) {
      window.clearTimeout(cityTimerRef.current);
      cityTimerRef.current = null;
      syncViewStateToUrl(latestViewRef.current);
      if (userEditedRef.current) {
        setSavedInBrowser(writeStoredViewState(latestViewRef.current));
      }
    } else if (viewSource !== "url") {
      syncViewStateToUrl(latestViewRef.current);
    }

    const shareableSavedIds = viewingShared
      ? sharedUpcoming.map((show) => show.id).slice(0, MAX_SHARED_SAVED_IDS)
      : savedOnly
        ? savedUpcoming
            .filter((show) => show.source !== "user")
            .map((show) => show.id)
            .slice(0, MAX_SHARED_SAVED_IDS)
        : [];

    const viewToCopy: ViewState = {
      ...latestViewRef.current,
      ...(shareableSavedIds.length > 0 ? { savedShowIds: shareableSavedIds } : {}),
    };
    const search = buildSearchFromViewState(viewToCopy, window.location.search);
    const shareUrl = `${window.location.origin}${window.location.pathname}${search}${window.location.hash}`;

    void copyTextToClipboard(shareUrl).then(() => {
      setCopied(true);
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        setCopied(false);
      }, 2000);
    });
  }

  function clearAdded() {
    if (!window.confirm("Take off every night you added in this browser?")) return;
    setState((prev) => {
      const removed = new Set(
        prev.shows.filter((show) => show.source === "user").map((show) => show.id),
      );
      return {
        ...prev,
        shows: prev.shows.filter((show) => show.source !== "user"),
        savedShowIds: prev.savedShowIds.filter((id) => !removed.has(id)),
      };
    });
  }

  const trimmedCity = cityFilter.trim();
  const tripCityName = trip ? (findCity(trip.city)?.city ?? trip.city) : "";
  const tripRange = trip ? formatRange(trip.start, trip.end) : "";

  return (
    <LazyMotion features={loadMotionFeatures} strict>
      <MotionConfig reducedMotion="user">
        <div className="app" ref={appRef}>
          <a className="skip-link" href="#listings">
            Skip to the listings
          </a>
          <Roster
            comedians={state.comedians}
            showCounts={showCounts}
            totalNights={upcoming.length}
            totalCities={totalCities}
            lastChecked={CATALOG_LAST_CHECKED}
            selectedIds={selectedIds}
            selectedComedian={selectedComedian}
            onToggle={toggleComedian}
            onClear={clearComedians}
            savedCount={savedUpcoming.length}
            onOpenSaved={openSaved}
            savedInBrowser={savedInBrowser}
            copied={copied}
            onCopyLink={handleCopyLink}
            theme={theme}
            onToggleTheme={() => {
              const next = theme === "dark" ? "light" : "dark";
              persistTheme(next);
              setTheme(next);
              trackEvent("theme_toggle", { theme: next });
            }}
            subscribeOpen={subscribeOpen}
            onToggleSubscribe={() => setSubscribeOpen((open) => !open)}
            canInstall={installPrompt !== null}
            onInstall={handleInstall}
            installHintVisible={installHintVisible}
          />
          <main className="main">
            {newShowIds.length > 0 ? (
              <section className="update-strip" aria-label="New tour dates since your last visit">
                <p className="update-summary">
                  <strong>
                    {newShowIds.length} new {newShowIds.length === 1 ? "night" : "nights"}
                  </strong>{" "}
                  since your last visit
                </p>
                <div className="update-actions">
                  <button
                    type="button"
                    className="update-toggle"
                    aria-pressed={showingNewOnly}
                    onClick={() => setJustNew((prev) => !prev)}
                  >
                    {showingNewOnly ? "Show all" : `Just new (${newShowIds.length})`}
                  </button>
                  <span className="update-sep" aria-hidden="true">
                    ·
                  </span>
                  <button type="button" className="update-dismiss" onClick={markSeen}>
                    Mark seen
                  </button>
                </div>
              </section>
            ) : null}
            {trimmedCity || trip ? (
              <div className="view-summary" aria-live="polite">
                <p className="view-summary-text">
                  {trimmedCity ? (
                    <span>
                      {restored ? "Restored filter: " : "Filter: "}
                      <strong>{trimmedCity}</strong>
                    </span>
                  ) : null}
                  {trimmedCity && trip ? (
                    <span className="view-summary-sep" aria-hidden="true">
                      ·
                    </span>
                  ) : null}
                  {trip ? (
                    <span>
                      Trip:{" "}
                      <strong>
                        {tripCityName}, {tripRange} ({tripHits.length}{" "}
                        {tripHits.length === 1 ? "night" : "nights"})
                      </strong>
                    </span>
                  ) : null}
                </p>
                {trip ? (
                  <a className="view-summary-link" href="#trip">
                    Jump to trip
                  </a>
                ) : null}
              </div>
            ) : null}
            <ErrorBoundary
              fallback={
                <section className="map-section" aria-label="Map of upcoming nights">
                  <MapFallback title="The map didn’t load">
                    <p>Every night is still in the listings below.</p>
                  </MapFallback>
                </section>
              }
            >
              <ShowMap
                shows={visibleShows}
                comedians={state.comedians}
                theme={theme}
                savedIds={savedIds}
                onToggleSave={toggleSaved}
              />
            </ErrorBoundary>
            <Agenda
              shows={visibleShows}
              cityPool={cityPool}
              comedians={state.comedians}
              selectedComedian={selectedComedian}
              today={today}
              cityFilter={cityFilter}
              onCityFilter={handleCityFilter}
              filtered={filtered}
              onClearFilters={clearFilters}
              copied={copied}
              onCopyLink={handleCopyLink}
              onRemove={removeShow}
              newShowIds={newShowIdSet}
              savedIds={savedIds}
              savedCount={savedUpcoming.length}
              savedOnly={savedOnly}
              sharedWatchlistCount={viewingShared ? sharedUpcoming.length : 0}
              onSaveSharedWatchlist={saveAllShared}
              onDismissSharedWatchlist={dismissShared}
              onToggleSavedOnly={handleToggleSavedOnly}
              onToggleSave={toggleSaved}
              onExportSaved={exportSaved}
              filterKey={filterKey}
            />
            <TripChecker
              comedians={state.comedians}
              selectedComedian={selectedComedian}
              pool={tripPool}
              matches={tripHits}
              today={today}
              active={trip}
              onSearch={handleTripSearch}
              onClear={clearTrip}
              savedIds={savedIds}
              onToggleSave={toggleSaved}
              copied={copied}
              onCopyLink={handleCopyLink}
            />
          </main>
          <footer className="foot">
            <p className="foot-note">
              Dates come from each comedian’s own tour page or the venue’s listing
              {CATALOG_LAST_CHECKED
                ? `, last checked ${formatCheckedDate(CATALOG_LAST_CHECKED)}`
                : " and are checked every week"}
              . If a time here disagrees with the venue, trust the venue.
            </p>
            <nav className="foot-links" aria-label="Tour dates by comedian">
              <h2>Tour dates by comedian</h2>
              <ul>
                {state.comedians
                  .filter((c) => PAGED_IDS.has(c.id))
                  .map((c) => (
                    <li key={c.id}>
                      <a href={`comedians/${c.id}/`}>{c.name}</a>
                    </li>
                  ))}
              </ul>
            </nav>
            <nav className="foot-links" aria-label="Comedy shows by city">
              <h2>Comedy shows by city</h2>
              <ul>
                {topCities.map((city) => (
                  <li key={city.slug}>
                    <a href={`cities/${city.slug}/`}>{city.city}</a>
                  </li>
                ))}
                <li>
                  <a href="cities/">All cities</a>
                </li>
              </ul>
            </nav>
            <p className="foot-tools">
              <button
                type="button"
                className="text-btn"
                onClick={() => setFooterSubscribeOpen((open) => !open)}
                aria-expanded={footerSubscribeOpen}
                aria-controls="footer-subscribe-panel"
              >
                Subscribe
              </button>
              {" · "}
              <button
                ref={addShowTriggerRef}
                type="button"
                className="text-btn"
                onClick={() => setFormOpen(true)}
              >
                Add a night you know about
              </button>
              {addedByVisitor ? (
                <>
                  {" · "}
                  <button type="button" className="text-btn" onClick={clearAdded}>
                    Clear nights you added
                  </button>
                </>
              ) : null}
            </p>
            {footerSubscribeOpen ? (
              <SubscribeStrip
                id="footer-subscribe-panel"
                selectedComedian={selectedComedian}
                canInstall={installPrompt !== null}
                onInstall={handleInstall}
                installHintVisible={installHintVisible}
              />
            ) : null}
          </footer>
          <AnimatePresence>
            {formOpen ? (
              <ShowForm
                key="add-show"
                comedians={state.comedians}
                returnFocusTo={addShowTriggerRef}
                onClose={() => setFormOpen(false)}
                onSave={addShow}
              />
            ) : null}
          </AnimatePresence>
        </div>
      </MotionConfig>
    </LazyMotion>
  );
}
