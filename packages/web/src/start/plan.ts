// The first screen of a page that this person has had: the grounds, the frames and the places of the words, drawn before
// anything of the app is there. `start/keepPlan.ts` takes it from the real page, and `page/plan.ts` puts it in the place
// of the outline that the page comes with (`build/outlines.ts`). Nothing else comes with this file.

/** What all of them are kept as, whatever shape they had. */
const KEPT = "loft/plan/";
/** With a number for its shape: what was kept in another one is not read. */
export const KEPT_AS = `${KEPT}2`;
export const PLAN_ID = "loft-plan";

/** Words, a frame, or a ground. */
type Shape = "words" | "frame" | "ground";
/**
 * What it is, where it is and how large, in whole pixels, how round it is, whether it is in the page or around it, and which of the
 * colors it has: words have that of all words. */
export type Part = readonly [
  shape: Shape,
  x: number,
  y: number,
  width: number,
  height: number,
  round: number,
  isMain: 0 | 1,
  color: number | null,
];

export interface Plan {
  readonly path: string;
  readonly isPhone: boolean;
  /** Its colors are of this mode. */
  readonly isDark: boolean;
  readonly width: number;
  readonly height: number;
  /** Where what is around the page ends: the sidebar. */
  readonly side: number;
  readonly colors: ReadonlyArray<string>;
  readonly parts: ReadonlyArray<Part>;
}
type Place = Pick<Plan, "path" | "isPhone" | "isDark">;

/** Each has an outline of its own in the page. */
type Kind = "list" | "page" | "settings" | "start" | "thread";
/** What stands at an address: on a phone the list of threads is a page, and without one a new thread is begun. */
export const kindOf = (path: string, isPhone: boolean): Kind => {
  if (path === "/" || path === "/threads") {
    return isPhone ? "list" : "start";
  }
  if (path === "/settings/all") {
    return "settings";
  }
  return /^\/(?:threads|projects)\/[^/]+$/.test(path) ? "thread" : "page";
};

/** As `useIsPhone` of @loft/ui has it, which is not to come with this. */
const PHONES = ["(width < 48rem)", "(pointer: coarse) and (height < 30rem)"];
/** Where the window is now. On a phone settings are pages of their own, and elsewhere they lie over the page. */
export function placeNow(): Place {
  const isPhone = PHONES.some((query) => window.matchMedia(query).matches);
  const settings = new URLSearchParams(window.location.search).get("settings");
  return {
    path: isPhone && settings !== null ? `/settings/${settings}` : window.location.pathname,
    isPhone,
    isDark: document.documentElement.hasAttribute("data-dark"),
  };
}

/** The dialog that settings are, which has all of a phone. */
export const SETTINGS = '[role=dialog][aria-label="Settings"]';

/** Those that are kept, the last one first. Nobody but the app writes them, and without them the page is as at first. */
export function keptPlans(): ReadonlyArray<Plan> {
  try {
    return JSON.parse(localStorage.getItem(KEPT_AS) ?? "[]");
  } catch {
    return [];
  }
}

const isKept = (key: string) => key.startsWith(KEPT);
/** Whether somebody is signed in on this device, as far as it can tell: all of them are gone once somebody is not. */
export const isKnownHere = (): boolean => {
  try {
    return Object.keys(localStorage).some(isKept);
  } catch {
    return false;
  }
};
/** Somebody is signed in, also before a page of theirs was kept. */
export const keepKnown = (): void => {
  try {
    localStorage.setItem(`${KEPT}known`, "");
  } catch {
    // Without room for it, the app comes a little later the next time.
  }
};
/** What somebody had on their page is nobody else's. */
export const forgetPlans = (): void => {
  for (const key of Object.keys(localStorage).filter(isKept)) {
    localStorage.removeItem(key);
  }
};

/** The one of this page, or else what is around another one, which is the same around all of them. */
export function planFor(plans: ReadonlyArray<Plan>, { path, isPhone, isDark }: Place): Plan | undefined {
  const fitting = plans.filter((plan) => plan.isPhone === isPhone && plan.isDark === isDark);
  const exact = fitting.find((plan) => plan.path === path);
  const beside = isPhone ? undefined : fitting.find(({ side }) => side > 0);
  return exact ?? (beside && { ...beside, parts: beside.parts.filter(([, , , , , , isMain]) => isMain === 0) });
}

/** The same in a window of another size: what is around the page keeps its width, and the page takes the rest. */
export function fitted(
  { width, height, side, parts }: Plan,
  to: { readonly width: number; readonly height: number },
): ReadonlyArray<Part> {
  const across = (to.width - side) / Math.max(1, width - side);
  const more = to.height - height;
  const atX = (x: number) => (x <= side ? x : side + (x - side) * across);
  return parts.map(([shape, x, y, w, h, ...rest]): Part => {
    // What is at the bottom stays there, and what goes down to it gets longer.
    const isLow = y > height * 0.6;
    const isLong = !isLow && y + h > height * 0.9;
    return [shape, atX(x), isLow ? y + more : y, atX(x + w) - atX(x), isLong ? h + more : h, ...rest];
  });
}

const TAGS = { words: "i", frame: "u", ground: "s" } as const;

function drawn(plan: Plan, main: 0 | 1): HTMLElement {
  const [group, words] = [document.createElement("div"), document.createElement("div")];
  words.className = "breathes";
  for (const [shape, x, y, width, height, round, isMain, color] of fitted(plan, {
    width: window.innerWidth,
    height: window.innerHeight,
  })) {
    if (isMain === main) {
      const one = document.createElement(TAGS[shape]);
      Object.assign(one.style, {
        left: `${x}px`,
        top: `${y}px`,
        width: `${width}px`,
        height: `${height}px`,
        borderRadius: `${round}px`,
        ...(color === null ? {} : { [shape === "frame" ? "borderColor" : "background"]: plan.colors[color] }),
      });
      (shape === "words" ? words : group).append(one);
    }
  }
  group.append(words);
  return group;
}

/** Puts it in the place of the outline that the page comes with, as far as there is one. */
export function layPlan(plan: Plan | undefined): void {
  const cover = document.getElementById(PLAN_ID);
  if (plan === undefined || cover === null) {
    return;
  }
  const around = drawn(plan, 0);
  around.className = "around";
  if (plan.parts.some(([, , , , , , isMain]) => isMain === 1)) {
    // All but what they lie on.
    for (const drawing of cover.querySelectorAll(":scope > div")) {
      drawing.remove();
    }
    cover.append(around, drawn(plan, 1));
    return;
  }
  cover.style.setProperty("--side", `${plan.side}px`);
  cover.querySelector(".around[data-of=side]")?.replaceWith(around);
}
