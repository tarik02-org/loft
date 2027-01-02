import { canTurn, KEEPS_SCROLL, slidePages, turnPage } from "@loft/ui/pages";
import { isPhoneNow } from "@loft/ui/useIsPhone";

import { nextPage, wayOfTab } from "#/components/phone/wayBack.ts";
import type { TabInFront } from "#/components/phone/wayBack.ts";

/** Where pages were scrolled to, by the number of their step in the history. */
const places = new Map<number, ReadonlyMap<string, number>>();
/** A page with rows comes back to one of them by itself, wherever that is by now. */
const knowsItsRow = (element: Element) =>
  element.matches("[data-app-page]") && element.querySelector("[data-anchor]") !== null;
const scrollers = () =>
  [...document.querySelectorAll<HTMLElement>(`[${KEEPS_SCROLL}]`)]
    .filter((element) => !knowsItsRow(element))
    .map((element) => [element.getAttribute(KEEPS_SCROLL) ?? "", element] as const);

/** Leaves the tabs out that nobody sees: each would be laid out as the page goes, and drawn for the picture of it. */
function leaveOut(): () => void {
  const unseen = [...document.querySelectorAll<HTMLElement>(".dv-render-overlay")].filter(
    ({ style }) => style.visibility === "hidden",
  );
  const set = (value: string) => {
    for (const { style } of unseen) {
      style.contentVisibility = value;
    }
  };
  set("hidden");
  return () => {
    set("");
  };
}

/** Draws the page that the router has come to. On a phone it comes and goes as pages do there. */
export function drawPage(draw: () => Promise<void>): Promise<void> {
  const { from, to, way, hasTabs } = nextPage();
  if (!isPhoneNow()) {
    return draw();
  }
  places.set(from, new Map(scrollers().map(([name, { scrollTop }]) => [name, scrollTop])));
  // Whoever goes further begins at the top.
  const known = to < from ? places.get(to) : undefined;
  const bringBack = () => {
    for (const [name, element] of scrollers()) {
      element.scrollTop = known?.get(name) ?? element.scrollTop;
    }
  };
  const takeIn = leaveOut();
  const drawAtPlace = () => draw().then(takeIn).then(bringBack);
  return way === undefined
    ? drawAtPlace()
    : turnPage(way, () => {
        const tab = hasTabs ? tabComes() : undefined;
        return drawAtPlace().then(() => (isTabThere() ? undefined : tab));
      });
}

/** Longer than that nobody is to wait for a page, so it comes without what is not there yet. */
const LONGEST_WAIT = 100;
let tellTab: (() => void) | undefined;
/** Resolves once a tab is shown, or nobody is to wait for it any more. */
const tabComes = () =>
  new Promise<void>((resolve) => {
    tellTab = resolve;
    window.setTimeout(resolve, LONGEST_WAIT);
  });

interface Front extends TabInFront {
  readonly page: HTMLElement;
  /** Whether a person has seen it. As a project is opened several come to the front, one after the other. */
  isSeen: boolean;
}
let front: Front | undefined;
/** Its project may have been made before it is shown. */
const isTabThere = () => front?.page.checkVisibility({ visibilityProperty: true }) === true;
/** What the tabs of a project are in. */
const DOCK = "[data-dock]";

/** Has a tab that has come to the front on a phone do so as a page. */
export function showTab(page: HTMLElement, tab: TabInFront): void {
  tellTab?.();
  const before = front;
  const own: Front = { ...tab, page, isSeen: false };
  front = own;
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      own.isSeen = true;
    });
  });
  if (
    before === undefined ||
    !before.isSeen ||
    before.page === page ||
    // One of another project went or came with all of that.
    before.page.closest(DOCK) !== page.closest(DOCK) ||
    !canTurn()
  ) {
    return;
  }
  const way = wayOfTab(before, tab);
  if (way !== undefined) {
    slidePages(way, { from: before.page, to: page });
  }
}
