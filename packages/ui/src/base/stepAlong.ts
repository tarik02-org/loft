import type { KeyboardEvent } from "react";

/** What the arrows go to: a button or a field itself, or the first one in it. */
export const STEP = { "data-step": "" } as const;
const REACHED = "button, input";

/** Goes from one `STEP` to the next with the arrows, and round at the ends. */
export function stepAlong(event: KeyboardEvent<HTMLElement>) {
  const way = { ArrowDown: 1, ArrowUp: -1 }[event.key];
  if (way === undefined || event.nativeEvent.isComposing) {
    return;
  }
  event.preventDefault();
  const steps = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-step]")];
  const at = steps.findIndex((step) => step.contains(document.activeElement));
  const next = at === -1 ? steps.at(way === 1 ? 0 : -1) : steps.at((at + way) % steps.length);
  (next?.matches(REACHED) === true ? next : next?.querySelector<HTMLElement>(REACHED))?.focus();
}

/** On what has a list of them in it. Lists that open over it have arrows of their own, and tell of them here too. */
export const STEPS = {
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => {
    if (event.target instanceof Element && event.target.closest("[data-step]") !== null) {
      stepAlong(event);
    }
  },
};
