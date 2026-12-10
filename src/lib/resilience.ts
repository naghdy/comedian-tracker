import type { FeatureBundle } from "motion/react";

export const MAP_LOAD_TIMEOUT_MS = 10_000;

export type GmAuthWindow = {
  gm_authFailure?: () => void;
};

export function registerGmAuthFailure(
  win: GmAuthWindow,
  onFailure: () => void,
): () => void {
  const previous = win.gm_authFailure;
  const handler = () => {
    try {
      onFailure();
    } finally {
      previous?.();
    }
  };

  win.gm_authFailure = handler;

  return () => {
    if (win.gm_authFailure !== handler) return;
    if (previous) {
      win.gm_authFailure = previous;
    } else {
      delete win.gm_authFailure;
    }
  };
}

export type TimerAPI = {
  setTimeout: typeof globalThis.setTimeout;
  clearTimeout: typeof globalThis.clearTimeout;
};

export function scheduleMapLoadTimeout(
  onTimeout: () => void,
  delayMs = MAP_LOAD_TIMEOUT_MS,
  timers: TimerAPI = globalThis,
): () => void {
  const id = timers.setTimeout(onTimeout, delayMs);
  return () => {
    timers.clearTimeout(id);
  };
}

export function loadMotionFeaturesWithFallback(
  loader: () => Promise<FeatureBundle>,
  onError: (message: string, error: unknown) => void = console.error,
): Promise<FeatureBundle> {
  return loader().catch((error) => {
    onError("Failed to load motion features:", error);
    return {} as FeatureBundle;
  });
}
