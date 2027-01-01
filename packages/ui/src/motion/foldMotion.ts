import { softly } from "#/motion/softly.ts";
import type { Softly } from "#/motion/softly.ts";
import { isCalm } from "#/page/appearance.ts";
import { onResize } from "#/page/onResize.ts";

// How everything that folds moves: its height goes to where it will be, and what is below follows by itself. The heights
// are the browser's own (`calc-size`), so what comes into it on the way counts too. Safari does not know them yet, so they are measured there.

export const FOLD_START = "loft:fold-start";
export const FOLD_END = "loft:fold-end";
/** On what moves now. */
export const FOLDING = "data-folding";

interface Sizing {
  readonly animation: Animation;
  /** The height that it began with. */
  readonly from: number;
  /** Whether it folds away, and does not only get another height. */
  readonly isFolding: boolean;
}
const sized = new Map<Element, Sizing>();
const sizes = (element: Element, animation: Animation, isFolding: boolean) => {
  for (const [other, before] of sized) {
    if (before.animation.playState !== "running") {
      sized.delete(other);
    }
  }
  sized.set(element, { animation, from: element.getBoundingClientRect().height, isFolding });
  return animation;
};

/**
 * Tells by how much what is in an element has grown since it was asked last by motions of its own, and not at once, and
 * whether something in it gets lower by one.
 */
export function makeSteps(within: Element) {
  const heights = new WeakMap<Animation, number>();
  return () => {
    let grown = 0;
    let isShrinking = false;
    for (const [element, sizing] of sized) {
      const { animation, from } = sizing;
      if (animation.playState === "running" && within.contains(element)) {
        const { height } = element.getBoundingClientRect();
        const before = heights.get(animation) ?? from;
        grown += Math.max(0, height - before);
        isShrinking ||= sizing.isFolding || height < before;
        heights.set(animation, height);
      }
    }
    return { grown, isShrinking };
  };
}

const canSize = () => CSS.supports("height", "calc-size(auto, size)");
/** Stops an animation without its rejected `finished` promise going unheard. */
const cancel = (animation: Animation | undefined) => {
  animation?.finished.catch(() => {});
  animation?.cancel();
};

/** From the upper end of what is in an element to the lower one, wherever that keeps to while it is cut off. */
function extentOf(element: HTMLElement): number {
  const boxes = [...element.children].map((child) => child.getBoundingClientRect()).filter(({ height }) => height > 0);
  return boxes.length === 0
    ? 0
    : Math.max(...boxes.map(({ bottom }) => bottom)) - Math.min(...boxes.map(({ top }) => top));
}

/**
 * Animates an element whose keyframes are made with its own height, at most as high as they say. Where that is measured,
 * they are made anew when what is in it gets another size meanwhile, so that it ends where it is then.
 */
function animateSized(
  element: HTMLElement,
  framesWith: (size: (most?: string) => string) => PropertyIndexedKeyframes,
  timing: KeyframeAnimationOptions,
  isFolding = false,
): Animation {
  if (canSize()) {
    return sizes(
      element,
      element.animate(
        framesWith((most) => (most === undefined ? "calc-size(auto, size)" : `calc-size(auto, min(size, ${most}))`)),
        timing,
      ),
      isFolding,
    );
  }
  let { height } = element.getBoundingClientRect();
  const around = height - extentOf(element);
  const frames = () => framesWith((most) => (most === undefined ? `${height}px` : `min(${height}px, ${most})`));
  const animation = sizes(element, element.animate(frames(), timing), isFolding);
  const { effect } = animation;
  const follow = () => {
    if (animation.playState !== "running" || !(effect instanceof KeyframeEffect)) {
      return;
    }
    const now = around + extentOf(element);
    if (Math.abs(now - height) > 0.1) {
      height = now;
      effect.setKeyframes(frames());
    }
    window.requestAnimationFrame(follow);
  };
  window.requestAnimationFrame(follow);
  return animation;
}

/** How many need nothing to move by itself now. */
let holding = 0;
/**
 * Has what folds, gets another height or follows an end be there at once, until what it answers is called: for who moves
 * all of it in one go. Not by a mark on the page: its styles would be worked out anew, twice.
 */
export function holdStill(): () => void {
  holding += 1;
  let isOver = false;
  return () => {
    holding -= isOver ? 0 : 1;
    isOver = true;
  };
}
/** Whether that is so now, or a person wants nothing to move that need not. */
export const isAtOnce = (): boolean => holding > 0 || isCalm();

let isStill = false;

/** What folds until the next frame is there at once: for going to a place, where nobody has seen the way there. */
export function foldAtOnce() {
  isStill = true;
  window.requestAnimationFrame(() => {
    isStill = false;
  });
}

interface FoldMotion {
  readonly isOpening: boolean;
  /** The CSS height it has while it is folded, at most. */
  readonly folded: string;
  /** Whether it only appears and goes, as what lies over other things: nothing makes room for it. */
  readonly lies: boolean;
  /** Whether nobody has pressed it: it folds as a turn ends. */
  readonly isByItself?: boolean;
  readonly onEnd: () => void;
}

const FRAME = 16;
/** So many frames may take longer than others, as what came is drawn. */
const FIRST = 3;

/** To draw what came may take longer than a frame. What is missed of the way then is not skipped. */
function beginSlowly(animation: Animation) {
  let last = 0;
  let count = 0;
  const look = () => {
    if (animation.playState !== "running") {
      return;
    }
    if (Number(animation.currentTime) > last + 1.5 * FRAME) {
      animation.currentTime = last + FRAME;
    }
    last = Number(animation.currentTime);
    count += 1;
    if (count < FIRST) {
      window.requestAnimationFrame(look);
    }
  };
  window.requestAnimationFrame(look);
}

const moving = new WeakMap<HTMLElement, () => void>();

/** How everything that moves by itself does. In a page without its styles nothing takes time: browsers refuse what is no number. */
export function motionOf(element: Element): { readonly duration: number; readonly easing: string } {
  const style = getComputedStyle(element);
  return {
    duration: milliseconds(style.getPropertyValue("--fold-duration")) || 0,
    easing: style.getPropertyValue("--fold-ease") || "linear",
  };
}

/** `160ms` or `.16s`, as builds write the same in the shortest way. */
const milliseconds = (written: string) => Number.parseFloat(written) * (/[\d.]s$/.test(written) ? 1000 : 1);

/**
 * Moves an element between folded and all of its height, from where it is by now if it moves already. Answers
 * whether it does, as it may also be there at once.
 */
export function moveFold(
  element: HTMLElement,
  { isOpening, folded, lies, isByItself = false, onEnd }: FoldMotion,
): boolean {
  const { top, height } = element.getBoundingClientRect();
  const isMoving = moving.has(element);
  const style = getComputedStyle(element);
  const { opacity } = style;
  stopFold(element);
  // What is out of sight does not move: of something long only the part down to the edge of the window does.
  const room = window.innerHeight - top;
  if (isStill || room <= 0 || !element.checkVisibility({ visibilityProperty: true }) || isAtOnce()) {
    return false;
  }
  const usual = motionOf(element);
  if (usual.duration === 0) {
    return false;
  }
  const { duration: longest, easing } = isByItself ? softly(0) : usual;
  // What goes away is not waited for.
  const duration = isOpening || isByItself ? longest : longest * 0.8;
  element.setAttribute(FOLDING, "");
  const sizing = lies
    ? element.animate({ translate: isOpening ? ["0 -0.25rem", "0 0"] : ["0 0", "0 -0.25rem"] }, { duration, easing })
    : animateSized(
        element,
        (size) => {
          const [least, most] = [size(folded), size(`${Math.ceil(room)}px`)];
          return { height: [isMoving ? `${height}px` : isOpening ? least : most, isOpening ? most : least] };
        },
        { duration, easing },
        !isOpening,
      );
  const isGoing = folded === "0px";
  const fading = isGoing
    ? element.animate(
        { opacity: [isMoving ? opacity : isOpening ? "0" : "1", isOpening ? "1" : "0"] },
        { duration: duration * (isByItself ? 0.5 : 0.75), easing: "ease-out", fill: "forwards" },
      )
    : undefined;
  const end = (told: Element | null) => {
    moving.delete(element);
    sizing.onfinish = null;
    cancel(sizing);
    cancel(fading);
    element.removeAttribute(FOLDING);
    told?.dispatchEvent(new Event(FOLD_END, { bubbles: true }));
  };
  moving.set(element, () => {
    end(element);
  });
  beginSlowly(sizing);
  sizing.onfinish = () => {
    // What has folded goes first, or it would be there with all of its height once more.
    const around = element.parentElement;
    moving.delete(element);
    onEnd();
    end(element.isConnected ? element : around);
  };
  element.dispatchEvent(new CustomEvent<boolean>(FOLD_START, { bubbles: true, detail: isOpening }));
  return true;
}

/** Leaves it where it was going to. Answers whether it moved. */
export function stopFold(element: HTMLElement): boolean {
  const stop = moving.get(element);
  stop?.();
  return stop !== undefined;
}

/**
 * Keeps an element as high as it was while what is in it now is measured, until what it answers is called. Without that
 * the page is shorter for a moment, and who is at its end is scrolled up by the browser. Where `easeHeight` measures the
 * element itself it has to have its own height.
 */
export function holdHeight(element: HTMLElement, height: number): () => void {
  if (!canSize()) {
    return () => {};
  }
  element.style.height = `${height}px`;
  return () => {
    element.style.height = "";
  };
}

/**
 * Lets an element get its height softly each time that more is written in it, for what stands below: that would be
 * pushed down line by line. Until what it answers is called.
 */
export function growSoftly(element: HTMLElement, content: HTMLElement): () => void {
  let height = content.offsetHeight;
  // It is told before anything is laid out for the next frame.
  const writing = new MutationObserver(() => {
    const now = content.offsetHeight;
    if (now > height) {
      easeHeight(element, height, { isByItself: true });
    }
    height = now;
  });
  writing.observe(content, { childList: true, characterData: true, subtree: true });
  return () => {
    writing.disconnect();
  };
}

interface Easing {
  readonly animation: Animation;
  /** How high it was as it was drawn last. More may have come into it since, of which it would have a part at once. */
  readonly drawn: () => number;
  /** How fast it gets higher, in pixels a second. */
  readonly speed: () => number;
}
const easing = new WeakMap<Element, Easing>();

interface EaseOptions {
  readonly fades?: boolean;
  /** Whether nobody has done anything for it: more is written, or something comes and goes as an agent works. */
  readonly isByItself?: boolean;
}

/**
 * Lets what has another height by now go there from the one it had. Only for what moves nothing that somebody pressed:
 * nobody is told of it.
 */
export function easeHeight(
  element: HTMLElement,
  before: number,
  { fades = false, isByItself = false }: EaseOptions = {},
) {
  const last = easing.get(element);
  // One that is still on its way goes on from where it is, and as fast.
  const isMoving = last?.animation.playState === "running";
  const [from, speed] = isMoving ? [last.drawn(), last.speed()] : [before, 0];
  cancel(last?.animation);
  if (isAtOnce() || document.hidden || !element.checkVisibility({ visibilityProperty: true })) {
    return;
  }
  const usual = motionOf(element);
  const soft: Softly | undefined =
    isByItself && usual.duration > 0 ? softly(element.getBoundingClientRect().height - from, speed) : undefined;
  const { duration, easing: ease } = soft ?? usual;
  const animation = animateSized(
    element,
    (size) => ({
      height: [`${from}px`, size()],
      overflowY: ["clip", "clip"],
      ...(fades ? { opacity: soft === undefined ? ["0", "1"] : ["0", "1", "1"] } : {}),
    }),
    { duration, easing: ease },
  );
  beginSlowly(animation);
  let drawn = from;
  const stop = onResize([element], () => {
    drawn = element.getBoundingClientRect().height;
  });
  Object.assign(animation, { onfinish: stop, oncancel: stop });
  easing.set(element, {
    animation,
    drawn: () => drawn,
    speed: () => soft?.speedAt(Number(animation.currentTime)) ?? 0,
  });
}
