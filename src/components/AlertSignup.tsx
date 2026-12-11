import { useEffect, useId, useState } from "react";
import { alertFormAction, buildAlertTags } from "../lib/alerts";
import { trackAlertSignup, type AlertSignupSource } from "../lib/analytics";

type Props = {
  label: string;
  source: AlertSignupSource;
  comedianId?: string;
  city?: string;
  tripWindow?: string;
  variant?: "inline" | "compact";
  placeholder?: string;
  buttonLabel?: string;
  note?: string;
  action?: string;
};

/**
 * Hosted email signup form (e.g. Buttondown or Kit) with hidden comedian,
 * city, or trip-window tags. Renders nothing when VITE_ALERT_FORM_ACTION
 * is unset or invalid.
 */
export function AlertSignup({
  label,
  source,
  comedianId,
  city,
  tripWindow,
  variant = "inline",
  placeholder,
  buttonLabel,
  note,
  action,
}: Props) {
  const endpoint = alertFormAction(action ?? import.meta.env.VITE_ALERT_FORM_ACTION);
  const inputId = useId();
  const [submitted, setSubmitted] = useState(false);

  useEffect(() => {
    setSubmitted(false);
  }, [comedianId, city, tripWindow]);

  if (!endpoint) return null;

  const tags = buildAlertTags({ comedianId, city, tripWindow });
  const isCompact = variant === "compact";
  const resolvedPlaceholder =
    placeholder ?? (isCompact ? "Email for weekly tour drops" : "you@example.com");
  const resolvedButton = buttonLabel ?? (isCompact ? "Subscribe" : "Notify me");
  const resolvedNote =
    note !== undefined ? note : isCompact ? "" : "Weekly check. Unsubscribe in one click.";

  function handleSubmit() {
    trackAlertSignup({
      source,
      comedianId,
      city,
      hasTripWindow: Boolean(tripWindow),
    });
    setSubmitted(true);
  }

  return (
    <div className={`alert-signup alert-signup--${variant}`}>
      <form
        className="alert-form"
        action={endpoint}
        method="post"
        target="_blank"
        onSubmit={handleSubmit}
      >
        <label className={isCompact ? "visually-hidden" : "alert-label"} htmlFor={inputId}>
          {label}
        </label>
        <div className="alert-row">
          <input
            id={inputId}
            className="alert-input"
            type="email"
            name="email"
            required
            autoComplete="email"
            placeholder={resolvedPlaceholder}
          />
          {tags.map((tag) => (
            <input key={tag} type="hidden" name="tag" value={tag} />
          ))}
          <button
            className={isCompact ? "btn btn-quiet alert-btn" : "btn alert-btn"}
            type="submit"
          >
            {resolvedButton}
          </button>
        </div>
      </form>
      {submitted ? (
        <p className="alert-status" role="status">
          Check the confirmation tab or your inbox to finish subscribing.
        </p>
      ) : resolvedNote ? (
        <p className="alert-note">{resolvedNote}</p>
      ) : null}
    </div>
  );
}
