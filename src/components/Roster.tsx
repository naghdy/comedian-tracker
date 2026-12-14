import { useState } from "react";
import type { Comedian } from "../types";
import { formatCheckedDate } from "../lib/display";
import { subscriptionLinks } from "../lib/feeds";
import type { CanonicalCity } from "../lib/geo";
import { MicIcon } from "./MicIcon";
import { SubscribeStrip } from "./SubscribeStrip";

type Props = {
  comedians: Comedian[];
  showCounts: Record<string, number>;
  totalNights: number;
  totalCities: number;
  lastChecked?: string;
  selectedIds: string[];
  selectedComedian: Comedian | null;
  selectedCity: CanonicalCity | null;
  hasCustomFilter: boolean;
  filteredShowCount: number;
  onDownloadFiltered: () => void;
  onToggle: (id: string) => void;
  onClear: () => void;
  savedCount: number;
  onOpenSaved: () => void;
  savedInBrowser: boolean;
  copied: boolean;
  onCopyLink: () => void;
  theme: "dark" | "light";
  onToggleTheme: () => void;
  subscribeOpen: boolean;
  onToggleSubscribe: () => void;
  canInstall: boolean;
  onInstall: () => void;
  installHintVisible: boolean;
};

/**
 * The masthead and the lineup. Names run as one line of credits, busiest
 * first, and double as the comedian filter. Anyone with no announced nights
 * sits on a quiet line of their own rather than filtering to an empty list.
 */
export function Roster({
  comedians,
  showCounts,
  totalNights,
  totalCities,
  lastChecked,
  selectedIds,
  selectedComedian,
  selectedCity,
  hasCustomFilter,
  filteredShowCount,
  onDownloadFiltered,
  onToggle,
  onClear,
  savedCount,
  onOpenSaved,
  savedInBrowser,
  copied,
  onCopyLink,
  theme,
  onToggleTheme,
  subscribeOpen,
  onToggleSubscribe,
  canInstall,
  onInstall,
  installHintVisible,
}: Props) {
  const [restingCalendarsOpen, setRestingCalendarsOpen] = useState(false);
  const filtering = selectedIds.length > 0;
  // Busiest first; ties keep the curator's order.
  const ordered = comedians
    .map((comedian, index) => ({ comedian, index, count: showCounts[comedian.id] ?? 0 }))
    .sort((a, b) => b.count - a.count || a.index - b.index);
  const touring = ordered.filter((entry) => entry.count > 0 || selectedIds.includes(entry.comedian.id));
  const resting = ordered.filter((entry) => entry.count === 0 && !selectedIds.includes(entry.comedian.id));

  return (
    <header className="top">
      <div className="masthead">
        <h1 className="wordmark">
          <MicIcon className="wordmark-mic" />
          Comedian Tracker
        </h1>
        <div className="masthead-links">
          {savedCount > 0 ? (
            <a href="#listings" className="masthead-saved" onClick={onOpenSaved}>
              Saved ({savedCount})
            </a>
          ) : null}
          <a href="#trip">Travelling?</a>
          <button
            type="button"
            className="text-btn"
            onClick={onToggleTheme}
            aria-pressed={theme === "light"}
          >
            {theme === "dark" ? "Lights up" : "Lights down"}
          </button>
          <button
            type="button"
            className="text-btn"
            onClick={onToggleSubscribe}
            aria-expanded={subscribeOpen}
            aria-controls="subscribe-panel"
          >
            Subscribe
          </button>
        </div>
      </div>

      <p className="standfirst">
        Where {touring.length} comics are playing next: {totalNights} nights in {totalCities}{" "}
        {totalCities === 1 ? "city" : "cities"}, taken from their own tour pages and{" "}
        {lastChecked ? `last checked ${formatCheckedDate(lastChecked)}` : "checked every week"}.
      </p>

      {subscribeOpen ? (
        <SubscribeStrip
          id="subscribe-panel"
          selectedComedian={selectedComedian}
          selectedCity={selectedCity}
          hasCustomFilter={hasCustomFilter}
          filteredShowCount={filteredShowCount}
          onDownloadFiltered={onDownloadFiltered}
          canInstall={canInstall}
          onInstall={onInstall}
          installHintVisible={installHintVisible}
        />
      ) : null}

      <div className="lineup" role="group" aria-labelledby="lineup-title">
        <div className="lineup-head">
          <h2 id="lineup-title">The lineup</h2>
          {filtering ? (
            <div className="lineup-controls">
              {savedInBrowser ? (
                <>
                  <span>Saved in this browser</span>
                  <span aria-hidden="true">·</span>
                </>
              ) : null}
              <button
                type="button"
                className="text-btn text-btn-accent"
                onClick={onCopyLink}
                aria-live="polite"
              >
                {copied ? "Copied" : "Copy link"}
              </button>
              <span aria-hidden="true">·</span>
              <button
                type="button"
                className="text-btn text-btn-accent"
                onClick={onClear}
              >
                Show everyone
              </button>
            </div>
          ) : (
            <p>Pick a name to see just their nights.</p>
          )}
        </div>
        {comedians.length === 0 ? (
          <p className="empty">No one on the list yet.</p>
        ) : (
          <ul className={`cast${filtering ? " is-filtering" : ""}`}>
            {touring.map(({ comedian, count }) => {
              const selected = selectedIds.includes(comedian.id);
              return (
                <li key={comedian.id}>
                  <button
                    type="button"
                    className={`act${selected ? " is-selected" : ""}`}
                    onClick={() => onToggle(comedian.id)}
                    aria-pressed={selected}
                  >
                    <span className="act-name">{comedian.name}</span>{" "}
                    <span className="act-count">{count}</span>
                    <span className="visually-hidden">
                      {" "}
                      upcoming {count === 1 ? "night" : "nights"}
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        )}
        {resting.length ? (
          <>
            <p className="resting">
              Not touring right now:{" "}
              {resting.map(({ comedian }, i) => (
                <span key={comedian.id}>
                  {i > 0 ? (i === resting.length - 1 ? " and " : ", ") : null}
                  <a href={`comedians/${comedian.id}/`}>{comedian.name}</a>
                </span>
              ))}
              .{" "}
              <span aria-hidden="true">·</span>{" "}
              <button
                type="button"
                className="subscribe-link"
                onClick={() => setRestingCalendarsOpen((open) => !open)}
                aria-expanded={restingCalendarsOpen}
                aria-controls="resting-calendars"
              >
                Follow their calendars
              </button>
            </p>
            {restingCalendarsOpen ? (
              <ul id="resting-calendars" className="resting-calendars">
                {resting.map(({ comedian }) => {
                  const links = subscriptionLinks(comedian);
                  return (
                    <li key={comedian.id}>
                      <span className="resting-cal-name">{comedian.name}:</span>{" "}
                      <a className="subscribe-link" href={links.webcalUrl}>
                        iCal
                      </a>
                      {" · "}
                      <a
                        className="subscribe-link"
                        href={links.icsHref}
                        download={links.icsDownloadName}
                      >
                        .ics
                      </a>
                      {" · "}
                      <a className="subscribe-link" href={links.atomHref}>
                        Atom
                      </a>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </>
        ) : null}
      </div>
    </header>
  );
}
