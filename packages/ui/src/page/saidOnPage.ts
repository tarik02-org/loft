const held = new Map<string, number>();

const change = (attribute: string, by: number) => {
  const count = (held.get(attribute) ?? 0) + by;
  held.set(attribute, count);
  document.documentElement.toggleAttribute(attribute, count > 0);
};

/**
 * For the `ref` of an element: `<html>` has this attribute for as long as one such element is there. A rule about the
 * whole page goes by that and not by `:has()` on `:root`, for which a browser looks through all of the page again with
 * each element that comes or goes anywhere.
 */
export const saidOnPage = (attribute: `data-${string}`) => (): (() => void) => {
  change(attribute, 1);
  return () => {
    change(attribute, -1);
  };
};
