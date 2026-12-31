import { flushSync } from "react-dom";

/**
 * Tells of the first size of these elements and of each other one, until what it answers is called. What `look` sets is
 * drawn in the same frame: by itself React would draw it in the next one, and the page would be seen to jump.
 */
export function onResize(elements: ReadonlyArray<Element>, look: () => void): () => void {
  const observer = new ResizeObserver(() => {
    flushSync(look);
  });
  for (const element of elements) {
    observer.observe(element);
  }
  return () => {
    observer.disconnect();
  };
}
