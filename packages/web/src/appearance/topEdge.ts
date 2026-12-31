/** WebKit passes over what is 10 high or less. */
const HEIGHT = "16px";

let strip: HTMLElement | undefined;
let told: string | undefined;

/**
 * Has an iPhone color the bar with its clock like the ground of the page, and its text so that it can be read there.
 *
 * Since iOS 26 it does not go by `theme-color`, but by what is fixed at the top of the page. It looks at that only as
 * something fixed comes or goes, and of an element as large as the screen, as the app is there, it keeps the first color
 * for good (`LocalFrameView::fixedContainerEdges` in WebKit). So a strip in the new color comes, is looked at, and goes.
 */
export function colorTopEdge(ground: string): void {
  // Only WebKit on phones and tablets knows this.
  if (ground === told || !CSS.supports("-webkit-touch-callout", "none")) {
    return;
  }
  told = ground;
  strip?.remove();
  const next = document.createElement("div");
  next.ariaHidden = "true";
  Object.assign(next.style, {
    position: "fixed",
    top: "0",
    left: "0",
    right: "0",
    height: HEIGHT,
    zIndex: "2147483647",
    backgroundColor: "var(--background)",
  });
  document.body.append(next);
  strip = next;
  // It has to be drawn once.
  window.requestAnimationFrame(() => {
    window.requestAnimationFrame(() => {
      next.remove();
    });
  });
}
