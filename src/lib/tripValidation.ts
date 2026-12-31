export type TripField = "city" | "start" | "end";

export type TripValidationErrors = Partial<Record<TripField, string>>;

export type TripValidationResult = {
  errors: TripValidationErrors;
  firstInvalidField: TripField | null;
};

export function validateTripForm(values: {
  city: string;
  start: string;
  end: string;
}): TripValidationResult {
  const errors: TripValidationErrors = {};

  if (!values.city.trim()) {
    errors.city = "Enter a city to check who is playing.";
  }
  if (!values.start) {
    errors.start = "Choose a start date.";
  }
  if (!values.end) {
    errors.end = "Choose an end date.";
  }

  const firstInvalidField: TripField | null = errors.city
    ? "city"
    : errors.start
      ? "start"
      : errors.end
        ? "end"
        : null;

  return { errors, firstInvalidField };
}
