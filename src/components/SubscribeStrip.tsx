import type { Comedian } from "../types";
import { subscriptionLinks } from "../lib/feeds";
import type { CanonicalCity } from "../lib/geo";

type Props = {
  id?: string;
  selectedComedian: Comedian | null;
  selectedCity?: CanonicalCity | null;
  hasCustomFilter?: boolean;
  filteredShowCount?: number;
  onDownloadFiltered?: () => void;
  canInstall: boolean;
  onInstall: () => void;
  installHintVisible: boolean;
};

/**
 * Compact editorial strip offering one-click calendar subscriptions (webcal://),
 * direct .ics download, Atom 1.0 feed, and PWA install, scoped to the active
 * city or single comedian filter, plus a one-click filtered .ics download when
 * a multi-comedian or combined filter is active.
 */
export function SubscribeStrip({
  id,
  selectedComedian,
  selectedCity = null,
  hasCustomFilter = false,
  filteredShowCount = 0,
  onDownloadFiltered,
  canInstall,
  onInstall,
  installHintVisible,
}: Props) {
  const links = subscriptionLinks({
    comedian: selectedComedian,
    city: selectedCity,
  });

  const scopeLabel = hasCustomFilter
    ? links.scope === "city"
      ? `Live feed for ${links.label} (all comedians):`
      : links.scope === "comedian"
        ? `Live feed for ${links.label} (all cities):`
        : "Live feed for all comedians:"
    : links.label
      ? `Weekly updates for ${links.label}:`
      : "Weekly updates for all comedians:";

  const ariaLabel = links.label
    ? links.scope === "city" && hasCustomFilter
      ? `Live feed for ${links.label} (all comedians)`
      : links.scope === "comedian" && hasCustomFilter
        ? `Live feed for ${links.label} (all cities)`
        : `Weekly updates for ${links.label}`
    : "Weekly updates for all comedians";

  const showFilteredDownload =
    hasCustomFilter && filteredShowCount > 0 && Boolean(onDownloadFiltered);

  return (
    <section
      id={id}
      className="subscribe-strip"
      aria-label={ariaLabel}
    >
      <div className="subscribe-strip-main">
        <div className="subscribe-links">
          <span className="subscribe-label">{scopeLabel}</span>
          <a className="subscribe-link" href={links.webcalUrl}>
            Subscribe to calendar (iCal)
          </a>
          <span className="subscribe-sep" aria-hidden="true">
            ·
          </span>
          <a
            className="subscribe-link"
            href={links.icsHref}
            download={links.icsDownloadName}
          >
            Download .ics
          </a>
          <span className="subscribe-sep" aria-hidden="true">
            ·
          </span>
          <a className="subscribe-link" href={links.atomHref}>
            Atom feed (RSS)
          </a>
          {showFilteredDownload ? (
            <>
              <span className="subscribe-sep" aria-hidden="true">
                ·
              </span>
              <button
                type="button"
                className="subscribe-link"
                onClick={onDownloadFiltered}
              >
                Download filtered .ics ({filteredShowCount})
              </button>
            </>
          ) : null}
          <span className="subscribe-sep" aria-hidden="true">
            ·
          </span>
          <button
            type="button"
            className="subscribe-link"
            onClick={onInstall}
            aria-expanded={!canInstall && installHintVisible ? true : undefined}
          >
            Install app
          </button>
        </div>
        <p className="subscribe-note">
          {showFilteredDownload
            ? "Live feeds update every Monday for the labeled scope. Download filtered .ics saves your exact current view."
            : hasCustomFilter
              ? "Live feeds update every Monday for the labeled scope. No account needed."
              : "Updates automatically every Monday. No account needed."}
        </p>
      </div>
      {installHintVisible ? (
        <p className="subscribe-install-hint" role="status">
          To install on your device, open your browser’s Share or menu button and choose
          “Add to Home Screen” or “Install app”.
        </p>
      ) : null}
    </section>
  );
}
