const UPWARD: ReadonlySet<string> = new Set(["ArrowUp", "PageUp", "Home"]);
const isUpward = ({ key, shiftKey }: KeyboardEvent) => UPWARD.has(key) || (key === " " && shiftKey);
const isField = (target: EventTarget | null) =>
  target instanceof HTMLElement && (target.isContentEditable || target.matches("input, textarea, select"));

interface GestureOptions {
  readonly scroller: HTMLElement;
  readonly content: Element;
  readonly signal: AbortSignal;
  /** Somebody goes upward, or selects something: they want to read there. */
  readonly onUp: () => void;
  /** A finger or a button of the mouse is down on it. */
  readonly onPress: () => void;
  /** Nothing is down on it any more. */
  readonly onRelease: () => void;
}

/** What a person does to something whose end is followed. */
export function onGestures({ scroller, content, signal, onUp, onPress, onRelease }: GestureOptions) {
  /** Whether a finger or a button is down on it: nothing moves under that. */
  let isTouched = false;
  /** Whether somebody wrote in a field beside it in this frame. */
  let isWritten = false;

  /** Whether something in it goes up first, as it scrolls by itself. */
  const goesUpInside = (target: EventTarget | null) => {
    let box = target instanceof Element ? target : null;
    while (box !== null && box !== scroller && box.scrollTop <= 0) {
      box = box.parentElement;
    }
    return box !== null && box !== scroller;
  };
  const goUp = (target: EventTarget | null) => {
    if (scroller.scrollTop > 0 && !goesUpInside(target)) {
      onUp();
    }
  };
  const release = () => {
    isTouched = false;
    onRelease();
  };
  const onPointerEnd = ({ pointerType }: PointerEvent) => {
    if (isTouched && pointerType !== "touch") {
      release();
    }
  };
  const onWrite = ({ target }: Event) => {
    if (isWritten || !isField(target) || (target instanceof Element && scroller.contains(target))) {
      return;
    }
    isWritten = true;
    // The scroll that comes of it is told of before this.
    window.requestAnimationFrame(() => {
      isWritten = false;
    });
  };

  const passive = { passive: true, signal } as const;
  scroller.addEventListener(
    "wheel",
    ({ deltaY, target, ctrlKey }) => {
      if (deltaY < 0 && !ctrlKey) {
        goUp(target);
      }
    },
    passive,
  );
  scroller.addEventListener(
    "keydown",
    (event) => {
      if (isUpward(event) && !isField(event.target)) {
        goUp(event.target);
      }
    },
    passive,
  );
  scroller.addEventListener(
    "pointerdown",
    (event) => {
      if (event.target === scroller) {
        // Its scroll bar tells of no end, and what is dragged there is a scroll.
        onPointerEnd(event);
      } else if (event.pointerType !== "touch") {
        isTouched = true;
        onPress();
      }
    },
    passive,
  );
  window.addEventListener("pointerup", onPointerEnd, passive);
  window.addEventListener("pointercancel", onPointerEnd, passive);
  scroller.addEventListener(
    "touchstart",
    () => {
      isTouched = true;
      onPress();
    },
    passive,
  );
  scroller.addEventListener("touchend", release, passive);
  scroller.addEventListener("touchcancel", release, passive);
  document.addEventListener(
    "selectionchange",
    () => {
      const selection = document.getSelection();
      if (selection !== null && !selection.isCollapsed && content.contains(selection.anchorNode)) {
        onUp();
      }
    },
    passive,
  );
  for (const type of ["keydown", "input"]) {
    document.addEventListener(type, onWrite, { ...passive, capture: true });
  }
  return { isTouched: () => isTouched, isWritten: () => isWritten };
}
