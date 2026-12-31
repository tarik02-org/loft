/** Whether something in sight is still waited for. A tab that is behind another one is not. */
const isComing = (page: Element) =>
  [...page.querySelectorAll("[data-coming]")].some(
    // What is waited for shows itself only a moment later, so where it is counts.
    ({ parentElement }) => parentElement?.checkVisibility({ visibilityProperty: true }) === true,
  );

/** The dock has what is in a tab in the page at once, and shows it only in the next frame. It has no mark of ours. */
const TAB = ".dv-render-overlay";
const isHidden = (page: Element) => {
  const tabs = [...page.querySelectorAll(TAB)];
  return tabs.length > 0 && !tabs.some((tab) => tab.checkVisibility({ visibilityProperty: true }));
};

/** Whether what a page is about is there, and not only the place for it. */
export const isDrawn = (page: Element): boolean =>
  // React hides all of it once more while a part of it is loaded.
  page.checkVisibility() && !isComing(page) && !isHidden(page) && page.textContent.trim() !== "";

/** Tells once it is so, unless what this answers is called before. */
export function onceDrawn(isThere: () => boolean, tell: () => void, root: Node = document.body): () => void {
  const watch = new MutationObserver(() => {
    if (isThere()) {
      watch.disconnect();
      tell();
    }
  });
  watch.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["style"] });
  return () => {
    watch.disconnect();
  };
}
