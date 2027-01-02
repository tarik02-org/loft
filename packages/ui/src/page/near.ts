const scrollerOf = (element: Element): Element | null => {
  let at = element.parentElement;
  while (at !== null && !/auto|scroll/.test(getComputedStyle(at).overflowY)) {
    at = at.parentElement;
  }
  return at;
};

/** Tells as it is so many pixels from being in sight, or less, until what this answers is called. */
export function onNear(element: Element, pixels: number, tell: () => void): () => void {
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        tell();
      }
    },
    // A margin counts only for what scrolls it: without that, it is near once it is in sight.
    { root: scrollerOf(element), rootMargin: `${pixels}px 0px` },
  );
  observer.observe(element);
  return () => {
    observer.disconnect();
  };
}
