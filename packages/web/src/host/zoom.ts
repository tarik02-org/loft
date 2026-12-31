/**
 * Has a pinch leave the size of the page as it is where only this is heard: in a tab of Safari on an iPhone or iPad, which
 * passes over what the `viewport` says, and for the pinch of a trackpad there, which has no touches for `touch-action`.
 */
export function holdZoom(): void {
  // Safari on a Mac has these events too, and there one may zoom.
  if (CSS.supports("-webkit-touch-callout", "none")) {
    document.addEventListener(
      "gesturestart",
      (event) => {
        event.preventDefault();
      },
      { passive: false },
    );
  }
}
