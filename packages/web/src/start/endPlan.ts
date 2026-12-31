import { isDrawn, onceDrawn } from "#/start/drawn.ts";
import { PLAN_ID, placeNow, SETTINGS } from "#/start/plan.ts";

/** What has not come by then is waited for in its own place. */
const LONGEST_MS = 15_000;

const cover = () => document.getElementById(PLAN_ID);

/** Whether the outline of the page is there still. */
export const isPlanUp = (): boolean => cover() !== null;

/** Takes all of it away, for a page that is not the app: to sign in, or what is said instead. */
export function endPlan(): void {
  cover()?.remove();
}

/** Whether what the page is about is there, and not only the place for it. */
const isPageThere = () => {
  const { path } = placeNow();
  // Beside the list of settings is a page of them, which a phone does not show there.
  const inSettings = path === "/settings/all" ? `${SETTINGS} nav` : SETTINGS;
  const page = document.querySelector(path.startsWith("/settings/") ? inSettings : "#root main");
  return page !== null && isDrawn(page);
};

/** Once the app is there: uncovers what is around the page at once, and the page itself as soon as that is there. */
export function endPlanByParts(): () => void {
  const plan = cover();
  if (plan === null) {
    return () => undefined;
  }
  if (isPageThere()) {
    endPlan();
    return () => undefined;
  }
  // What is around the page can be used from now on.
  const side = document.querySelector("[data-app-sidebar]")?.getBoundingClientRect().right ?? 0;
  plan.style.clipPath = `inset(0 0 0 ${side}px)`;
  const stop = () => {
    unwatch();
    window.clearTimeout(longest);
  };
  const end = () => {
    stop();
    endPlan();
  };
  const unwatch = onceDrawn(isPageThere, end);
  const longest = window.setTimeout(end, LONGEST_MS);
  return stop;
}
