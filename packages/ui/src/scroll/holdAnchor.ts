import { anchorAt, END, isSameAnchor, scrollTopOf } from "#/scroll/anchor.ts";
import type { Anchor, Rows } from "#/scroll/anchor.ts";
import type { Kept } from "#/page/kept.ts";
import { onResize } from "#/page/onResize.ts";
import { makeEndFollow } from "#/scroll/endFollow.ts";
import { makeFoldStill } from "#/scroll/foldStill.ts";
import { makeRoom } from "#/scroll/room.ts";
import { onGestures } from "#/scroll/scrollGestures.ts";
import { makeScrollPlace } from "#/scroll/scrollPlace.ts";

export interface HoldOptions {
  readonly scroller: HTMLElement;
  /** What is in it, whose height changes. */
  readonly content: Element;
  /** An empty element that lies in it from its top, for the room that what gets shorter at an end that is followed leaves. */
  readonly floor?: HTMLElement;
  readonly rows: () => Rows;
  readonly kept: Kept<Anchor | undefined>;
  /**
   * Whether its end is followed, as more comes there. It then begins at its end; with `"grown"` it begins at its top and
   * goes to the end once it grows.
   */
  readonly follow?: "end" | "grown" | undefined;
  /** Whether what comes at its end was there before, and is only read later: then it is shown, and not followed. */
  readonly isOpening?: (() => boolean) | undefined;
  /** Told whether the end is followed now. */
  readonly onEnd?: ((isAtEnd: boolean) => void) | undefined;
}

export interface Hold {
  /** Puts what is held where it was. For after a change that no size tells of. */
  readonly settle: () => void;
  /** Goes to the end, or is there at once. */
  readonly toEnd: (isAtOnce?: boolean) => void;
  /** Scrolls there for a person, and stays there, also when that is near the end: what is at `line` stays in sight. */
  readonly goTo: (top: number, line: number) => void;
  readonly stop: () => void;
}

/** How near the end counts as being there. */
const AT_END = 40;

/**
 * Keeps an element scrolled to the same row, however much comes or goes above and below, until a person scrolls. A row
 * that is not there yet is waited for: meanwhile the nearest one is shown.
 */
export function holdAnchor({
  scroller,
  content,
  floor,
  rows,
  kept,
  follow,
  isOpening = () => false,
  onEnd,
}: HoldOptions): Hold {
  // The browser would hold on to another row at the same time.
  scroller.style.overflowAnchor = "none";
  const listening = new AbortController();
  const { signal } = listening;

  let anchor = kept.read() ?? (follow === "end" ? END : undefined);
  const isAtEnd = () => anchor?._tag === "End";

  const place = makeScrollPlace(scroller, content);
  const room = makeRoom({ floor: follow === "end" ? floor : undefined, place });
  const following = makeEndFollow({
    scroller,
    content,
    place,
    rows,
    room,
    isOpening,
    onTaken: () => {
      letGo();
    },
  });

  // What folds near the end leaves nothing further down. Who has let go there still sees it until more comes.
  const tellEnd = () => onEnd?.(isAtEnd() || room.left() > 0 || (follow === "end" && place.toContentEnd() < AT_END));
  const hold = (next: Anchor | undefined) => {
    if (!isSameAnchor(anchor, next)) {
      kept.write(next);
    }
    anchor = next;
    if (next?._tag !== "End") {
      following.leave();
    } else {
      following.begin();
    }
    tellEnd();
  };
  /** Stays from now on where it is, for a person who wants to read there. */
  const letGo = () => {
    if (!isAtEnd() || !place.isShown()) {
      return;
    }
    place.accept();
    const here = anchorAt(rows(), place.expected());
    if (here !== undefined) {
      hold(here);
    }
  };

  const gestures =
    follow === undefined
      ? undefined
      : onGestures({
          scroller,
          content,
          signal,
          onUp: letGo,
          onPress: following.pause,
          onRelease: () => {
            settle();
          },
        });

  /** Not over nothing: what gets shorter near the end takes down also what is held. But nothing moves under a finger. */
  const goTo = (wanted: number) => {
    const last = place.now() + place.toContentEnd();
    const top = gestures?.isTouched() === true ? wanted : Math.max(0, Math.min(wanted, last));
    room.fit(top, top - place.expected());
    place.put(top);
  };
  const settle = () => {
    if (!place.isShown()) {
      return;
    }
    const still = folds.now();
    if (still !== undefined && still.element.isConnected) {
      goTo(place.placeOf(still.element) - still.top);
    } else if (anchor === undefined) {
      // Without any row nothing says where that is, and it stays as far down as it is.
      place.put(follow === "grown" || rows().count === 0 ? place.now() : 0);
    } else if (anchor._tag === "End") {
      if (gestures?.isTouched() !== true) {
        following.go();
      }
    } else {
      const top = scrollTopOf(anchor, rows());
      if (top === undefined) {
        return;
      }
      goTo(top);
      tellEnd();
    }
  };

  const folds = makeFoldStill({
    scroller,
    place,
    signal,
    onStart: following.pause,
    onEnd: ({ top }) => {
      settle();
      const line = place.now() + Math.max(0, top);
      folds.letGo();
      // Also who has folded again what they had unfolded there.
      const left = place.toContentEnd();
      const isThere = follow !== undefined && left < 1 && (isAtEnd() || left > -1);
      following.leave();
      hold(isThere ? END : anchorAt(rows(), place.now(), line));
    },
  });

  const onScroll = () => {
    const top = place.now();
    const before = place.expected();
    if (!place.isShown() || Math.abs(top - before) < 1) {
      return;
    }
    const isUp = top < before;
    if (gestures?.isWritten() === true && isUp && isAtEnd()) {
      // The field was a line lower for a moment, and the browser cut off what was scrolled further than that.
      place.put(Math.min(before, place.end()));
      settle();
      return;
    }
    place.accept();
    folds.letGo();
    room.fit(top);
    // Going up leaves the end, however little, unless that itself has come up.
    const isThere = room.left() === 0 && place.end() - top < (isUp ? 1 : AT_END);
    if (follow !== undefined && (isThere || (isAtEnd() && !isUp))) {
      // More may have come since the scroll this tells of; only going up leaves the end.
      hold(END);
    } else if (top <= 0 && follow === undefined) {
      // Who is at the top wants to see what comes there.
      hold(undefined);
    } else {
      hold(anchorAt(rows(), top));
    }
  };

  scroller.addEventListener("scroll", onScroll, { passive: true, signal });
  let height = content.clientHeight;
  const stopContent = onResize([content], () => {
    const isGrown = content.clientHeight > height && height > 0;
    height = content.clientHeight;
    if (follow === "grown" && anchor === undefined && folds.now() === undefined && isGrown) {
      hold(END);
    }
    settle();
  });
  const stopFrame = onResize([scroller], () => {
    settle();
  });
  settle();
  tellEnd();
  return {
    settle,
    toEnd: (isAtOnce = false) => {
      folds.letGo();
      if (isAtOnce) {
        place.put(place.now() + place.toContentEnd());
      }
      hold(END);
      settle();
    },
    goTo: (top, line) => {
      folds.letGo();
      place.put(top);
      // What is all in sight has its end there too.
      hold(follow === "end" && place.end() < AT_END ? END : anchorAt(rows(), place.now(), line));
    },
    stop: () => {
      listening.abort();
      stopContent();
      stopFrame();
      following.leave();
    },
  };
}
