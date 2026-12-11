import { useEffect, useMemo, useRef, useState } from "react";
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
import {
  filterShows,
  slugify,
  sortChronological,
  todayISO,
  tripMatches,
  upcomingShows,
} from "./lib/filters";
import { CATALOG_LAST_CHECKED, SEED_COMEDIANS, SEED_SHOWS } from "./lib/seedData";
import { citiesByNights } from "./lib/seo";
import { parseUrlState, serializeUrlState } from "./lib/urlState";
import type { Show, TripQuery } from "./types";

const loadMotionFeatures = () =>
  loadMotionFeaturesWithFallback(() =>
    import("./lib/motionFeatures").then((mod) => mod.default),
  );

const PAGED_IDS = new Set(SEED_COMEDIANS.map((c) => c.id));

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
  const [initialUrl] = useState(() =>
    typeof window === "undefined"
      ? { selectedIds: [], cityFilter: "", trip: null }
      : parseUrlState(window.location.search, validComedianIds),
  );
  const [theme, setTheme] = useState<Theme>(() =>
    typeof window === "undefined" ? "dark" : readTheme(),
  );
  const [selectedIds, setSelectedIds] = useState<string[]>(initialUrl.selectedIds);
  const [cityFilter, setCityFilter] = useState(initialUrl.cityFilter);
  const [justNew, setJustNew] = useState(false);
  const [trip, setTrip] = useState<TripQuery | null>(initialUrl.trip);
  const [formOpen, setFormOpen] = useState(false);
  const [subscribeOpen, setSubscribeOpen] = useState(false);
  const [footerSubscribeOpen, setFooterSubscribeOpen] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installHintVisible, setInstallHintVisible] = useState(false);
  const appRef = useRef<HTMLDivElement>(null);
  const addShowTriggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    applyTheme(theme);
  }, [theme]);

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
    const nextSearch = serializeUrlState(
      { selectedIds, cityFilter, trip },
      window.location.search,
    );
    const nextUrl = `${window.location.pathname}${nextSearch}${window.location.hash}`;
    const currentUrl = `${window.location.pathname}${window.location.search}${window.location.hash}`;
    if (nextUrl !== currentUrl) {
      window.history.replaceState(window.history.state, "", nextUrl);
    }
  }, [selectedIds, cityFilter, trip]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    function handlePopState() {
      const parsed = parseUrlState(window.location.search, validComedianIds);
      setSelectedIds(parsed.selectedIds);
      setCityFilter(parsed.cityFilter);
      setTrip(parsed.trip);
    }
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [validComedianIds]);

  // Past nights stay in storage but are hidden everywhere: map, agenda,
  // trip checker and roster counts all start from today.
  const today = todayISO();
  const upcoming = useMemo(
    () => upcomingShows(state.shows, today),
    [state.shows, today],
  );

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

  // What the dates' city box suggests from: every filter but the city itself.
  const activePool = useMemo(
    () =>
      showingNewOnly
        ? upcoming.filter((show) => newShowIdSet.has(show.id))
        : upcoming,
    [upcoming, showingNewOnly, newShowIdSet],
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
    setSelectedIds((current) =>
      current.includes(id) ? current.filter((x) => x !== id) : [...current, id],
    );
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
    }));
  }

  const filterKey = `${selectedIds.join(",")}|${cityFilter.trim().toLowerCase()}|${showingNewOnly ? "new" : "all"}`;
  const filtered = selectedIds.length > 0 || cityFilter.trim() !== "" || showingNewOnly;
  const addedByVisitor = state.shows.some((show) => show.source === "user");

  function clearFilters() {
    setSelectedIds([]);
    setCityFilter("");
    setJustNew(false);
  }

  function markSeen() {
    setJustNew(false);
    setState((prev) => advanceSeenShows(prev, today));
  }

  function clearAdded() {
    if (!window.confirm("Take off every night you added in this browser?")) return;
    setState((prev) => ({
      ...prev,
      shows: prev.shows.filter((show) => show.source !== "user"),
    }));
  }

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
            onClear={() => setSelectedIds([])}
            theme={theme}
            onToggleTheme={() => {
              const next = theme === "dark" ? "light" : "dark";
              persistTheme(next);
              setTheme(next);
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
            <ErrorBoundary
              fallback={
                <section className="map-section" aria-label="Map of upcoming nights">
                  <MapFallback title="The map didn’t load">
                    <p>Every night is still in the listings below.</p>
                  </MapFallback>
                </section>
              }
            >
              <ShowMap shows={visibleShows} comedians={state.comedians} theme={theme} />
            </ErrorBoundary>
            <Agenda
              shows={visibleShows}
              cityPool={cityPool}
              comedians={state.comedians}
              selectedComedian={selectedComedian}
              today={today}
              cityFilter={cityFilter}
              onCityFilter={setCityFilter}
              filtered={filtered}
              onClearFilters={clearFilters}
              onRemove={removeShow}
              newShowIds={newShowIdSet}
              filterKey={filterKey}
            />
            <TripChecker
              comedians={state.comedians}
              selectedComedian={selectedComedian}
              pool={tripPool}
              matches={tripHits}
              today={today}
              active={trip}
              onSearch={setTrip}
              onClear={() => setTrip(null)}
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
