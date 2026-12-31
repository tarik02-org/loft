/** What is on its way now to where it stands already. */
const gliding = new Map<Element, Animation>();

/** Has an element go to where it stands from so many pixels below that, or above. */
export function glideFrom(element: HTMLElement, distance: number, timing: KeyframeAnimationOptions): void {
  gliding.get(element)?.cancel();
  const animation = element.animate({ translate: [`0 ${distance}px`, "0 0"] }, timing);
  gliding.set(element, animation);
  const end = () => {
    if (gliding.get(element) === animation) {
      gliding.delete(element);
    }
  };
  animation.addEventListener("finish", end);
  animation.addEventListener("cancel", end);
}

/** How far below where it stands an element is seen now, for who measures it on the way. */
export function leftToGlide(element: Element): number {
  let left = 0;
  for (const [row] of gliding) {
    if (row.contains(element)) {
      const [, down = "0"] = getComputedStyle(row).translate.split(" ");
      left += Number.parseFloat(down);
    }
  }
  return left;
}
