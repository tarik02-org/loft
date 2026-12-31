import { noteActing, noteTouching } from "@loft/client/waking/acting";

/** What a page only gets from somebody who is there. `scroll` is none of it: an answer that grows scrolls too. */
const ACTS = ["pointerdown", "pointermove", "keydown", "wheel", "touchmove"] as const;

/** From now on. It goes for as long as the page. */
export function watchActing(): void {
  for (const act of ACTS) {
    window.addEventListener(act, noteTouching, { capture: true, passive: true });
  }
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible") {
      noteActing();
    }
  });
}
