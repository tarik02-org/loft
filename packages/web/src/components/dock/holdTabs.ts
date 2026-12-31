/**
 * Keeps the tabs of a strip as wide as they are while one of them is pressed. That comes to the front and gets wider, and
 * the others make room. But only once it is dragged does the browser look what is where the press was, and would take the
 * tab beside it.
 */
export function holdTabs(pressed: EventTarget): void {
  const strip = pressed instanceof Element ? pressed.closest(".dv-tabs-container") : null;
  if (strip === null) {
    return;
  }
  const held = [...strip.querySelectorAll<HTMLElement>(".dv-tab")].map((tab) => ({
    tab,
    width: tab.getBoundingClientRect().width,
  }));
  for (const { tab, width } of held) {
    tab.style.flex = `0 0 ${width}px`;
  }
  const over = new AbortController();
  const letGo = () => {
    over.abort();
    // Not before the click, which is for what is under the pointer too.
    window.requestAnimationFrame(() => {
      for (const { tab } of held) {
        tab.style.flex = "";
      }
    });
  };
  // Canceled is what the browser calls it as a drag begins.
  window.addEventListener("pointerup", letGo, { signal: over.signal });
  window.addEventListener("pointercancel", letGo, { signal: over.signal });
}
