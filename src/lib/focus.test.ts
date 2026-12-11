import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  FOCUSABLE_SELECTOR,
  getFocusableElements,
  getNextFocusTarget,
  isFocusableElement,
  restoreFocus,
  type FocusTarget,
} from "./focus";

describe("getNextFocusTarget", () => {
  const controls = ["comedian", "title", "save", "cancel"] as const;

  it("returns null when there are no focusable controls", () => {
    assert.equal(getNextFocusTarget([], null, false), null);
    assert.equal(getNextFocusTarget([], null, true), null);
  });

  it("wraps forward from the last control to the first", () => {
    assert.equal(getNextFocusTarget(controls, "cancel", false), "comedian");
  });

  it("wraps backward from the first control to the last", () => {
    assert.equal(getNextFocusTarget(controls, "comedian", true), "cancel");
  });

  it("defers to native tab order for interior controls", () => {
    assert.equal(getNextFocusTarget(controls, "comedian", false), null);
    assert.equal(getNextFocusTarget(controls, "title", false), null);
    assert.equal(getNextFocusTarget(controls, "title", true), null);
    assert.equal(getNextFocusTarget(controls, "cancel", true), null);
  });

  it("keeps focus trapped when only one control exists", () => {
    assert.equal(getNextFocusTarget(["only"], "only", false), "only");
    assert.equal(getNextFocusTarget(["only"], "only", true), "only");
  });

  it("pulls focus back into the dialog if active element is outside", () => {
    assert.equal(getNextFocusTarget(controls, null, false), "comedian");
    assert.equal(getNextFocusTarget(controls, null, true), "cancel");
    assert.equal(getNextFocusTarget(controls, "outside" as never, false), "comedian");
    assert.equal(getNextFocusTarget(controls, "outside" as never, true), "cancel");
  });
});

describe("isFocusableElement and getFocusableElements", () => {
  it("filters out disabled, hidden, aria-hidden, negative-tabindex, and inert elements", () => {
    const visible = { tabIndex: 0 };
    const disabledProp = { disabled: true, tabIndex: 0 };
    const disabledAttr = { hasAttribute: (n: string) => n === "disabled" };
    const hidden = { hidden: true, tabIndex: 0 };
    const ariaHidden = { getAttribute: (n: string) => (n === "aria-hidden" ? "true" : null) };
    const negativeTab = { tabIndex: -1 };
    const insideInert = { closest: (sel: string) => (sel.includes("inert") ? ({} as Element) : null) };

    assert.equal(isFocusableElement(visible), true);
    assert.equal(isFocusableElement(disabledProp), false);
    assert.equal(isFocusableElement(disabledAttr), false);
    assert.equal(isFocusableElement(hidden), false);
    assert.equal(isFocusableElement(ariaHidden), false);
    assert.equal(isFocusableElement(negativeTab), false);
    assert.equal(isFocusableElement(insideInert), false);

    let queriedSelector = "";
    const fakeContainer = {
      querySelectorAll(selector: string) {
        queriedSelector = selector;
        return [
          visible,
          disabledProp,
          disabledAttr,
          hidden,
          ariaHidden,
          negativeTab,
          insideInert,
        ] as unknown as NodeListOf<HTMLElement>;
      },
    } as unknown as ParentNode;

    const result = getFocusableElements(fakeContainer);
    assert.equal(queriedSelector, FOCUSABLE_SELECTOR);
    assert.deepEqual(result, [visible]);
  });
});

describe("restoreFocus", () => {
  function target(isConnected: boolean): FocusTarget & { focused: number } {
    return {
      isConnected,
      focused: 0,
      focus() {
        this.focused += 1;
      },
    };
  }

  it("focuses the primary element when connected", () => {
    const primary = target(true);
    const fallback = target(true);
    assert.equal(restoreFocus(primary, fallback), true);
    assert.equal(primary.focused, 1);
    assert.equal(fallback.focused, 0);
  });

  it("falls back when primary is disconnected or missing", () => {
    const primary = target(false);
    const fallback = target(true);
    assert.equal(restoreFocus(primary, fallback), true);
    assert.equal(primary.focused, 0);
    assert.equal(fallback.focused, 1);
  });

  it("safely skips focus restoration when no target is connected", () => {
    const primary = target(false);
    const fallback = target(false);
    assert.equal(restoreFocus(primary, fallback), false);
    assert.equal(restoreFocus(null, undefined), false);
    assert.equal(primary.focused, 0);
    assert.equal(fallback.focused, 0);
  });
});
