import type { Comedian } from "../types";
import { subscriptionLinks } from "../lib/feeds";

type Props = {
  id?: string;
  selectedComedian: Comedian | null;
  canInstall: boolean;
  onInstall: () => void;
  installHintVisible: boolean;
};

/**
 * Compact editorial strip offering one-click calendar subscriptions (webcal://),
 * direct .ics download, Atom 1.0 feed, and PWA install, scoped to the active
 * comedian filter when a single comedian is selected.
 */
export function SubscribeStrip({
  id,
  selectedComedian,
  canInstall,
  onInstall,
  installHintVisible,
}: Props) {
  const links = subscriptionLinks(selectedComedian);

  return (
    <section
      id={id}
      className="subscribe-strip"
      aria-label={
        links.label
          ? `Weekly updates for ${links.label}`
          : "Weekly updates for all comedians"
      }
    >
      <div className="subscribe-strip-main">
        <div className="subscribe-links">
          <span className="subscribe-label">
            {links.label ? `Weekly updates for ${links.label}:` : "Weekly updates:"}
          </span>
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
          Updates automatically every Monday. No account needed.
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
