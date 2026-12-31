import { isCalm } from "#/page/appearance.ts";
import { motionOf } from "#/motion/foldMotion.ts";

// For what others draw, whose heights are not ours to move: things go to their new places from where they were.

type Places = ReadonlyMap<string, DOMRect>;

/** How long it may take until what was pressed is drawn. */
const LONGEST_WAIT = 300;

/**
 * To be called before something changes in `root`: what `find` tells, by names that stay, then slides to where it is, and
 * what is new appears.
 */
export function slide(root: Node, find: () => ReadonlyMap<string, HTMLElement>) {
  if (isCalm()) {
    return;
  }
  const placesOf = (): Places => new Map([...find()].map(([name, element]) => [name, element.getBoundingClientRect()]));
  const before = placesOf();
  // Told right after it is drawn, and before anybody sees it.
  const observer = new MutationObserver(() => {
    const now = placesOf();
    const hasChanged = now.size !== before.size || [...now].some(([name, { top }]) => before.get(name)?.top !== top);
    if (!hasChanged) {
      return;
    }
    observer.disconnect();
    // What comes from far away comes from the edge of what is in sight.
    const most = window.innerHeight;
    for (const [name, element] of find()) {
      const from = before.get(name)?.top;
      const by = Math.max(-most, Math.min(most, (from ?? 0) - (now.get(name)?.top ?? 0)));
      if (from === undefined) {
        element.animate({ opacity: ["0", "1"] }, motionOf(element));
      } else if (by !== 0) {
        element.animate({ transform: [`translateY(${by}px)`, "none"] }, motionOf(element));
      }
    }
  });
  observer.observe(root, { attributes: true, childList: true, subtree: true });
  window.setTimeout(() => {
    observer.disconnect();
  }, LONGEST_WAIT);
}
