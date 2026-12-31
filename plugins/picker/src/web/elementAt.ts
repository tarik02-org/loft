export interface Point {
  readonly x: number;
  readonly y: number;
}

const isWithin = (element: Element, { x, y }: Point): boolean => {
  const { left, right, top, bottom } = element.getBoundingClientRect();
  return x >= left && x < right && y >= top && y < bottom;
};

/** What takes presses there, also within the shadow of another element. */
function pressedAt(point: Point, root: DocumentOrShadowRoot = document): Element | null {
  const found = root.elementFromPoint(point.x, point.y);
  const inside = found?.shadowRoot && pressedAt(point, found.shadowRoot);
  return inside ?? found;
}

/** What a person sees at a place. The browser passes over what is turned off, such as a button. */
export function elementAt(point: Point): Element | undefined {
  const pressed = pressedAt(point);
  if (pressed === null) {
    return undefined;
  }
  const off = [...pressed.querySelectorAll(":disabled, [data-disabled]")].findLast(
    (one) => one.checkVisibility({ visibilityProperty: true }) && isWithin(one, point),
  );
  // A line of a drawing says nothing by itself.
  return off ?? pressed.closest("svg") ?? pressed;
}

/** The one around it, also out of a shadow. */
export const around = (element: Element): Element | undefined => {
  if (element.parentElement !== null) {
    return element.parentElement;
  }
  const root = element.getRootNode();
  return root instanceof ShadowRoot ? root.host : undefined;
};
