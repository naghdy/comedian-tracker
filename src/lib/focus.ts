export const FOCUSABLE_SELECTOR = [
  "a[href]",
  "button:not([disabled])",
  "input:not([disabled]):not([type='hidden'])",
  "select:not([disabled])",
  "textarea:not([disabled])",
  "[tabindex]:not([tabindex='-1'])",
].join(", ");

export type FocusableCandidate = {
  disabled?: boolean;
  hidden?: boolean;
  tabIndex?: number;
  hasAttribute?: (name: string) => boolean;
  getAttribute?: (name: string) => string | null;
  closest?: (selector: string) => Element | null;
};

export function isFocusableElement(el: FocusableCandidate): boolean {
  if (el.disabled || el.hidden) return false;
  if (el.hasAttribute?.("disabled")) return false;
  if (el.getAttribute?.("aria-hidden") === "true") return false;
  if (typeof el.tabIndex === "number" && el.tabIndex < 0) return false;
  if (el.closest?.("[inert], [hidden]")) return false;
  return true;
}

export function getFocusableElements(container: ParentNode): HTMLElement[] {
  return Array.from(
    container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR),
  ).filter((el) => isFocusableElement(el));
}

/**
 * Returns the element to focus when trapping Tab / Shift+Tab inside a dialog,
 * or `null` to let the browser's native tab order advance between interior controls.
 */
export function getNextFocusTarget<T>(
  focusables: readonly T[],
  active: T | null,
  shiftKey: boolean,
): T | null {
  if (focusables.length === 0) return null;
  const first = focusables[0];
  const last = focusables[focusables.length - 1];

  if (active === null || !focusables.includes(active)) {
    return shiftKey ? last : first;
  }
  if (shiftKey && active === first) return last;
  if (!shiftKey && active === last) return first;
  return null;
}

export type FocusTarget = {
  isConnected: boolean;
  focus: () => void;
};

export function restoreFocus(
  primary: FocusTarget | null | undefined,
  fallback?: FocusTarget | null,
): boolean {
  if (primary?.isConnected) {
    primary.focus();
    return true;
  }
  if (fallback?.isConnected) {
    fallback.focus();
    return true;
  }
  return false;
}
