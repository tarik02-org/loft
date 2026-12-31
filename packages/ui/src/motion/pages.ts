import { isCalm } from "#/page/appearance.ts";

// From one page of a phone to the next. A deeper one comes over the one before from the right, which goes a little to the
// left under it, and goes back the same way.

/** Into a page, or back out of it. */
export type Way = "in" | "out";

/** By this name what scrolls in a page says that it is to be where it was for who comes back to it. */
export const KEEPS_SCROLL = "data-keeps-scroll";

/** On the page while it is turned: styles go by it. */
const TURNS = "data-turns";
const DURATION = 280;
const easing = () => getComputedStyle(document.documentElement).getPropertyValue("--fold-ease") || "ease-out";

/** Where the deeper of two pages is while the other one is in front, and where that one is under it. */
const ASIDE = { over: "100% 0", under: "-25% 0" };
const DIMMED = 0.6;
const framesOf = (way: Way): { readonly over: PropertyIndexedKeyframes; readonly under: PropertyIndexedKeyframes } =>
  way === "in"
    ? { over: { translate: [ASIDE.over, "0 0"] }, under: { translate: ["0 0", ASIDE.under], opacity: [1, DIMMED] } }
    : { over: { translate: ["0 0", ASIDE.over] }, under: { translate: [ASIDE.under, "0 0"], opacity: [DIMMED, 1] } };

const progressOf = (move: Animation | undefined) => move?.effect?.getComputedTiming().progress ?? 0;

/** Has moves go on from where they are after a part of the way, which is not that part of the time. */
function goOnFrom(moves: ReadonlyArray<Animation>, part: number): void {
  const [first] = moves;
  if (first === undefined || part <= 0) {
    return;
  }
  let [before, after] = [0, DURATION];
  for (let times = 0; times < 12; times += 1) {
    const middle = (before + after) / 2;
    first.currentTime = middle;
    if (progressOf(first) < part) {
      before = middle;
    } else {
      after = middle;
    }
  }
  for (const move of moves) {
    move.currentTime = before;
  }
}

let turning: symbol | undefined;

/** Whether pages are to be turned now. */
export const canTurn = (): boolean => !isCalm() && !document.hidden;

/**
 * Has the page that `draw` draws come in the place of the one there is. The browser takes a picture of that for as long, so
 * nothing of it is kept or drawn twice. Resolves once the new one is drawn, which takes presses from then on. Whoever goes
 * on before it is there finds it in its place at once, as the browser ends one of these for the next.
 */
export function turnPage(way: Way, draw: () => Promise<void>): Promise<void> {
  // Not all browsers have it.
  if (!("startViewTransition" in document) || !canTurn()) {
    return draw();
  }
  const page = document.documentElement;
  const own = Symbol(way);
  turning = own;
  let moves: ReadonlyArray<Animation> = [];
  page.setAttribute(TURNS, way);
  const { ready, finished, updateCallbackDone } = document.startViewTransition(draw);
  const move = (pseudoElement: string, frames: PropertyIndexedKeyframes) =>
    page.animate(frames, { duration: DURATION, easing: easing(), fill: "both", pseudoElement });
  const [over, under] = way === "in" ? ["new", "old"] : ["old", "new"];
  const begin = () => {
    const frames = framesOf(way);
    moves = [
      move(`::view-transition-${over}(root)`, frames.over),
      move(`::view-transition-${under}(root)`, frames.under),
    ];
  };
  // It fails where the next one has come before it, or nobody looks.
  ready.then(begin, () => undefined);
  const end = () => {
    for (const one of moves) {
      one.cancel();
    }
    if (turning === own) {
      turning = undefined;
      page.removeAttribute(TURNS);
    }
  };
  finished.then(end, end);
  return updateCallbackDone;
}

const sliding = new WeakMap<HTMLElement, () => void>();
/**
 * The same for two that are both on the page: `to` is shown there from now on, and `from` is not, and may have no room any
 * more. All that differs meanwhile is of the moves, and gone with them.
 */
export function slidePages(way: Way, { from, to }: { readonly from: HTMLElement; readonly to: HTMLElement }): void {
  const [over, under] = way === "in" ? [to, from] : [from, to];
  const isUnderWay = sliding.has(from) && sliding.has(to);
  const now = over.getAnimations().find(({ playState }) => playState === "running");
  const gone = isUnderWay ? 1 - progressOf(now) : 0;
  sliding.get(from)?.();
  sliding.get(to)?.();
  const timing = { duration: DURATION, easing: easing() };
  const frames = framesOf(way);
  const stays = { visibility: ["visible", "visible"], width: ["100%", "100%"] };
  const moves = [
    over.animate({ ...frames.over, zIndex: [2, 2], ...(over === from ? stays : {}) }, timing),
    under.animate({ ...frames.under, ...(under === from ? stays : {}) }, timing),
  ];
  goOnFrom(moves, gone);
  from.inert = true;
  const end = () => {
    sliding.delete(from);
    sliding.delete(to);
    from.inert = false;
    for (const move of moves) {
      move.cancel();
    }
  };
  sliding.set(from, end);
  sliding.set(to, end);
  moves[0]?.addEventListener("finish", end);
}
