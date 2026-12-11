import { useEffect, useRef, useState, type FormEvent, type RefObject } from "react";
import { useIsPresent } from "motion/react";
import * as m from "motion/react-m";
import type { Comedian, Show } from "../types";
import { getFocusableElements, getNextFocusTarget, restoreFocus } from "../lib/focus";
import { knownCities } from "../lib/geo";
import { safeHttpUrl } from "../lib/safeUrl";
import { trackEvent } from "../lib/telemetry";

type Props = {
  comedians: Comedian[];
  onClose: () => void;
  onSave: (show: Omit<Show, "id">) => void;
  returnFocusTo?: RefObject<HTMLElement | null>;
};

export function ShowForm({ comedians, onClose, onSave, returnFocusTo }: Props) {
  const [city, setCity] = useState("");
  const [ticketUrl, setTicketUrl] = useState("");
  const [ticketUrlError, setTicketUrlError] = useState<string | null>(null);
  const dialogRef = useRef<HTMLDivElement>(null);
  const firstFieldRef = useRef<HTMLSelectElement>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const isPresent = useIsPresent();
  const cities = knownCities();
  const known = cities.some(
    (c) => c.toLowerCase() === city.trim().toLowerCase(),
  );

  useEffect(() => {
    previousFocusRef.current =
      document.activeElement instanceof HTMLElement
        ? document.activeElement
        : null;

    const dialog = dialogRef.current;
    const initialTarget =
      firstFieldRef.current ??
      (dialog ? getFocusableElements(dialog)[0] : undefined);
    initialTarget?.focus();

    return () => {
      const active = document.activeElement;
      const shouldRestore =
        !active ||
        active === document.body ||
        (dialog !== null && dialog.contains(active));
      if (shouldRestore) {
        restoreFocus(returnFocusTo?.current, previousFocusRef.current);
      }
    };
  }, [returnFocusTo]);

  useEffect(() => {
    if (!isPresent) return;

    function onKey(event: KeyboardEvent) {
      if (event.key === "Escape") {
        onClose();
        return;
      }
      if (event.key !== "Tab") return;

      const dialog = dialogRef.current;
      if (!dialog) return;

      const focusables = getFocusableElements(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        return;
      }

      const active =
        document.activeElement instanceof HTMLElement
          ? document.activeElement
          : null;
      const next = getNextFocusTarget(focusables, active, event.shiftKey);
      if (next) {
        event.preventDefault();
        next.focus();
      }
    }

    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [isPresent, onClose]);

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const comedianId = String(data.get("comedianId") ?? "");
    const title = String(data.get("title") ?? "").trim();
    const venue = String(data.get("venue") ?? "").trim();
    const cityValue = String(data.get("city") ?? "").trim();
    const date = String(data.get("date") ?? "");
    if (!comedianId || !title || !venue || !cityValue || !date) return;
    const rawTicketUrl = String(data.get("ticketUrl") ?? "").trim();
    const safeTicketUrl = rawTicketUrl ? safeHttpUrl(rawTicketUrl) : undefined;
    if (rawTicketUrl && !safeTicketUrl) {
      setTicketUrlError("Ticket link must start with http:// or https://.");
      return;
    }
    setTicketUrlError(null);
    const isPinnedCity = cities.some(
      (c) => c.toLowerCase() === cityValue.toLowerCase(),
    );
    trackEvent("user_show_saved", {
      comedian_id: comedianId,
      is_pinned_city: isPinnedCity,
    });
    onSave({
      comedianId,
      title,
      venue,
      city: cityValue,
      region: String(data.get("region") ?? "").trim() || undefined,
      country: String(data.get("country") ?? "").trim() || undefined,
      date,
      time: String(data.get("time") ?? "").trim() || undefined,
      ticketUrl: safeTicketUrl,
      source: "user",
    });
  }

  return (
    <m.div
      ref={dialogRef}
      className="modal"
      role="dialog"
      aria-modal="true"
      aria-labelledby="add-show-title"
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.18 }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <m.form
        className="modal-card"
        onSubmit={submit}
        initial={{ opacity: 0, y: 12, scale: 0.985 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 8, scale: 0.99 }}
        transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
      >
        <h2 id="add-show-title">Add a night</h2>
        <p className="section-lede">It stays in this browser and nobody else sees it.</p>
        <label className="field">
          <span>Comedian</span>
          <select
            ref={firstFieldRef}
            name="comedianId"
            required
            defaultValue={comedians[0]?.id}
          >
            {comedians.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className="field">
          <span>Title</span>
          <input name="title" placeholder="Tour or show name" required />
        </label>
        <div className="grid-2">
          <label className="field">
            <span>Venue</span>
            <input name="venue" placeholder="Venue" required />
          </label>
          <label className="field">
            <span>City</span>
            <input
              name="city"
              list="city-options"
              placeholder="Seattle"
              required
              value={city}
              onChange={(e) => setCity(e.target.value)}
            />
            <datalist id="city-options">
              {cities.map((c) => (
                <option key={c} value={c} />
              ))}
            </datalist>
          </label>
        </div>
        {city && !known ? (
          <p className="hint">
            “{city}” isn’t on the map yet, so the night will be listed but not
            pinned.
          </p>
        ) : null}
        <div className="grid-2">
          <label className="field">
            <span>Region / state</span>
            <input name="region" placeholder="WA" />
          </label>
          <label className="field">
            <span>Country</span>
            <input name="country" placeholder="US" />
          </label>
        </div>
        <div className="grid-2">
          <label className="field">
            <span>Date</span>
            <input name="date" type="date" required />
          </label>
          <label className="field">
            <span>Time</span>
            <input name="time" type="time" />
          </label>
        </div>
        <label className="field">
          <span>Ticket link (optional)</span>
          <input
            name="ticketUrl"
            type="url"
            pattern="[Hh][Tt][Tt][Pp][Ss]?://.*"
            title="Enter a link starting with http:// or https://"
            placeholder="https://"
            value={ticketUrl}
            onChange={(e) => {
              setTicketUrl(e.target.value);
              if (ticketUrlError) setTicketUrlError(null);
            }}
            aria-invalid={ticketUrlError ? true : undefined}
          />
        </label>
        {ticketUrlError ? (
          <p className="hint" role="alert">
            {ticketUrlError}
          </p>
        ) : null}
        <div className="form-actions">
          <button className="btn" type="submit">
            Save night
          </button>
          <button className="btn btn-quiet" type="button" onClick={onClose}>
            Cancel
          </button>
        </div>
      </m.form>
    </m.div>
  );
}
