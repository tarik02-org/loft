export type ScrollPlace = ReturnType<typeof makeScrollPlace>;

/** Where a scroller is and what of its content is where. It knows where we have put it: anywhere else a person has. */
export function makeScrollPlace(scroller: HTMLElement, content: Element) {
  let expected = scroller.scrollTop;
  const accept = () => {
    expected = scroller.scrollTop;
  };
  const move = (top: number) => {
    scroller.scrollTop = top;
    accept();
  };
  const end = () => scroller.scrollHeight - scroller.clientHeight;
  /** The nearest place that there is. A finger draws an iPhone's further than that, and it goes back by itself. */
  const within = (top: number) => Math.min(Math.max(0, top), end());
  const topIn = (element: Element) => element.getBoundingClientRect().top - scroller.getBoundingClientRect().top;
  /** Where the content ends, from the top of all. */
  const contentEnd = () => topIn(content) + scroller.scrollTop + content.getBoundingClientRect().height;
  return {
    now: () => scroller.scrollTop,
    expected: () => expected,
    /** Takes where it is now for where it should be. */
    accept,
    move,
    /** Goes there, unless it is as good as there, or on its way back there: that would break off. */
    put: (top: number) => {
      const isThere = Math.abs(scroller.scrollTop - top) < 0.5 || within(scroller.scrollTop) === within(top);
      if (isThere) {
        accept();
      } else {
        move(top);
      }
    },
    isPastEnd: () => scroller.scrollTop > end() + 1,
    /** A tab in the back has no sizes. */
    isShown: () => scroller.clientHeight > 0,
    end,
    height: () => scroller.clientHeight,
    contentEnd,
    /** How far from the end of what there is, without the room after it. */
    toContentEnd: (top = scroller.scrollTop) => contentEnd() - top - scroller.clientHeight,
    /** From the top edge of what is in sight. */
    topIn,
    /** From the top of all. */
    placeOf: (element: Element) => topIn(element) + scroller.scrollTop,
  };
}
