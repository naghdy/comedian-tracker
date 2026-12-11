import { useEffect, useMemo, useRef, useState } from "react";
import { AnimatePresence, LazyMotion, MotionConfig } from "motion/react";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Roster } from "./components/Roster";
import { SubscribeStrip } from "./components/SubscribeStrip";
import { TripChecker } from "./components/TripChecker";
import { MapFallback, ShowMap } from "./components/ShowMap";
import { Agenda } from "./components/Agenda";
import { ShowForm } from "./components/ShowForm";
import { restoreFocus } from "./lib/focus";
import { loadMotionFeaturesWithFallback } from "./lib/resilience";
import { useTrackerState } from "./lib/storage";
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
import { SEED_COMEDIANS } from "./lib/seedData";
import { downloadIcs, formatShowsIcs } from "./lib/calendar";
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
  const [savedOnly, setSavedOnly] = useState(false);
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

  const comediansById = useMemo(
    () => Object.fromEntries(state.comedians.map((c) => [c.id, c])),
    [state.comedians],
  );

  const basePool = savedOnly ? savedUpcoming : upcoming;

  // What the dates' city box suggests from: every filter but the city itself.
  const cityPool = useMemo(
    () => filterShows(basePool, { comedianIds }),
    [basePool, comedianIds],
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
    const target = savedOnly ? visibleShows : savedUpcoming;
    if (target.length === 0) return;
    const ics = formatShowsIcs(target, comediansById, {
      calName: "Comedian Tracker — Saved Shows",
    });
    downloadIcs("comedian-tracker-saved.ics", ics);
  }

  function openSaved() {
    setSavedOnly(true);
    setSelectedIds([]);
    setCityFilter("");
  }

  const filterKey = `${savedOnly ? "saved" : "all"}|${selectedIds.join(",")}|${cityFilter.trim().toLowerCase()}`;
  const filtered = savedOnly || selectedIds.length > 0 || cityFilter.trim() !== "";
  const addedByVisitor = state.shows.some((show) => show.source === "user");

  function clearFilters() {
    setSavedOnly(false);
    setSelectedIds([]);
    setCityFilter("");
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
            selectedIds={selectedIds}
            selectedComedian={selectedComedian}
            onToggle={toggleComedian}
            onClear={() => setSelectedIds([])}
            savedCount={savedUpcoming.length}
            onOpenSaved={openSaved}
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
              onCityFilter={setCityFilter}
              filtered={filtered}
              onClearFilters={clearFilters}
              onRemove={removeShow}
              savedIds={savedIds}
              savedCount={savedUpcoming.length}
              savedOnly={savedOnly}
              onToggleSavedOnly={() => setSavedOnly((current) => !current)}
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
              onSearch={setTrip}
              onClear={() => setTrip(null)}
              savedIds={savedIds}
              onToggleSave={toggleSaved}
            />
          </main>
          <footer className="foot">
            <p className="foot-note">
              Dates come from each comedian’s own tour page or the venue’s listing and are
              checked every week. If a time here disagrees with the venue, trust the venue.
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
