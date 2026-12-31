import type { ScrollPlace } from "#/scroll/scrollPlace.ts";

export type Room = ReturnType<typeof makeRoom>;

interface RoomOptions {
  /** An empty element that lies in the scroller from its top, and does not move what else is there; none without room. */
  readonly floor: HTMLElement | undefined;
  readonly place: Pick<ScrollPlace, "contentEnd" | "toContentEnd">;
}

/**
 * The room after the content, for as long as somebody is where only that lets them be: what gets shorter at the end would
 * take all that is above it down.
 */
export function makeRoom({ floor, place: { contentEnd, toContentEnd } }: RoomOptions) {
  let room = 0;
  /** Where the content ended when that was said. */
  let known = 0;
  const set = (pixels: number) => {
    // A scroller goes by whole pixels, and a part of one is no room.
    room = pixels < 1 ? 0 : pixels;
    known = contentEnd();
    if (floor !== undefined) {
      // Without any room it is as low as the content: a browser would scroll what is shorter for only a moment.
      floor.style.height = `${known + pixels}px`;
    }
  };
  /** How much there may be now that the last of the content has moved by so much: what has gone below that is room. */
  const most = (moved: number) =>
    floor === undefined ? 0 : room + (known > 0 ? Math.max(0, known + moved - contentEnd()) : 0);
  return {
    left: () => room,
    most,
    clear: () => {
      set(0);
    },
    /** Leaves as much as it takes to be scrolled there, but not more than there may be. */
    fit: (top: number, moved?: number) => {
      const missing = top <= 0 ? 0 : Math.max(0, -toContentEnd(top));
      set(missing < 1 ? missing : Math.min(missing, moved === undefined ? room : most(moved)));
    },
  };
}
