import { keptHere } from "#/page/kept.ts";
import type { Kept } from "#/page/kept.ts";
import type { Anchor } from "#/scroll/anchor.ts";

const places = new Map<string, Kept<Anchor | undefined>>();

/** Where a page was scrolled to, until the app is closed: also for who comes to it another way than back. */
export function keptPlace(page: string): Kept<Anchor | undefined> {
  const known = places.get(page) ?? keptHere<Anchor>();
  places.set(page, known);
  return known;
}
