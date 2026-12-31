import type { MenuEntry } from "@loft/ui/ContextMenu";

// What the menu of a field has below what is done to its text. A field knows nothing of that menu, and it nothing of the
// field but where it is.

const offered = new WeakMap<Element, () => ReadonlyArray<MenuEntry>>();

/** Has the menus of the fields within an element offer more, until what it answers is called. */
export function offerBesideText(within: Element, entries: () => ReadonlyArray<MenuEntry>): () => void {
  offered.set(within, entries);
  return () => {
    offered.delete(within);
  };
}

/** What there is for a field, by the nearest element around it that offers something. */
export function besideText(field: Element | null): ReadonlyArray<MenuEntry> {
  for (let around = field; around !== null; around = around.parentElement) {
    const entries = offered.get(around);
    if (entries !== undefined) {
      return entries();
    }
  }
  return [];
}
