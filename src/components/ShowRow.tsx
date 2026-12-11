import * as m from "motion/react-m";
import type { Comedian, Show } from "../types";
import { buildResaleSearchUrl, resolvePrimaryTicketLink } from "../lib/affiliate";
import { trackTicketClick } from "../lib/analytics";
import { formatShowDate } from "../lib/filters";
import { bareCity, formatTime, placeLabel, tourTitle } from "../lib/display";
import { downloadIcs, formatShowIcs, showIcsFilename } from "../lib/calendar";
import { safeHttpUrl } from "../lib/safeUrl";
import { trackEvent } from "../lib/telemetry";

type Props = {
  show: Show;
  comedian?: Comedian;
  isNew?: boolean;
  saved?: boolean;
  onToggleSave?: (id: string) => void;
  onRemove?: (id: string) => void;
  surface?: "agenda" | "trip_checker";
};

const EASE = [0.22, 1, 0.36, 1] as const;

/** One night in the listings: who, the tour, where, when, and the ticket link. */
export function ShowRow({
  show,
  comedian,
  isNew,
  saved = false,
  onToggleSave,
  onRemove,
  surface = "agenda",
}: Props) {
  const name = comedian?.name ?? "Unknown";
  const tour = tourTitle(name, show.title);
  const time = formatTime(show.time);
  const ticketHref = safeHttpUrl(show.ticketUrl);
  // Only nights this visitor added can be taken off; the published ones stay put.
  const removable = onRemove && show.source === "user";
  const primary = ticketHref ? resolvePrimaryTicketLink(ticketHref) : null;
  const resale = buildResaleSearchUrl({
    comedianName: name,
    city: bareCity(show),
    date: show.date,
    venue: show.venue,
  });

  function handleCalendar() {
    downloadIcs(showIcsFilename(show, comedian), formatShowIcs(show, comedian));
  }

  return (
    <m.li
      className="row"
      exit={{ opacity: 0, height: 0 }}
      transition={{ duration: 0.2, ease: EASE }}
    >
      <p className="row-who">
        <span className="row-name">{name}</span>
        {isNew ? <span className="tag">New</span> : null}
        {tour ? <span className="row-tour">{tour}</span> : null}
        {show.sample ? <span className="tag">Sample</span> : null}
        {show.source === "user" ? <span className="tag">Added by you</span> : null}
      </p>
      <p className="row-where">
        <span className="row-venue">{show.venue}</span>
        <span className="row-place">{placeLabel(show)}</span>
      </p>
      <p className="row-time">{time ?? <span className="row-tba">Time TBA</span>}</p>
      <p className="row-actions">
        <span className="row-actions-primary">
          {onToggleSave ? (
            <button
              type="button"
              className={`row-action row-save${saved ? " is-saved" : ""}`}
              onClick={() => onToggleSave(show.id)}
              aria-pressed={saved}
              aria-label={`${saved ? "Remove" : "Save"} ${name} at ${show.venue}, ${formatShowDate(show.date)} ${saved ? "from" : "to"} saved nights`}
            >
              {saved ? "Saved" : "Save"}
            </button>
          ) : null}
          <button
            type="button"
            className="row-action"
            onClick={handleCalendar}
            aria-label={`Download calendar event for ${name} at ${show.venue}, ${formatShowDate(show.date)}`}
          >
            Calendar
          </button>
          {primary ? (
            <a
              className="tickets"
              href={primary.href}
              target="_blank"
              rel={primary.isAffiliate ? "noopener sponsored" : "noopener noreferrer"}
              onClick={() => {
                trackEvent("ticket_click", {
                  surface,
                  comedian_id: show.comedianId,
                  city: show.city,
                });
                trackTicketClick({
                  comedianId: show.comedianId,
                  showDate: show.date,
                  destinationDomain: primary.domain,
                  linkType: "primary",
                });
              }}
            >
              Tickets
              <span className="visually-hidden">
                {" "}
                for {name} at {show.venue}, {formatShowDate(show.date)} (opens in a new tab)
              </span>
            </a>
          ) : (
            <span className="no-tickets">No link yet</span>
          )}
        </span>
        {resale ? (
          <a
            className="resale"
            href={resale.href}
            target="_blank"
            rel="noopener sponsored"
            onClick={() =>
              trackTicketClick({
                comedianId: show.comedianId,
                showDate: show.date,
                destinationDomain: resale.domain,
                linkType: "resale",
              })
            }
          >
            Resale
            <span className="visually-hidden">
              {" "}
              tickets for {name} at {show.venue}, {formatShowDate(show.date)} (opens in a new tab)
            </span>
          </a>
        ) : null}
        {removable ? (
          <button
            type="button"
            className="remove"
            onClick={() => onRemove(show.id)}
            aria-label={`Remove ${name}, ${show.venue}, ${show.date}`}
            title="Remove this night"
          >
            Remove
          </button>
        ) : null}
      </p>
    </m.li>
  );
}
