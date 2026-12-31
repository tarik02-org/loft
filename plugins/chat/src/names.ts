import { NOBODY } from "@loft/domain/replies";

const LONGEST = 40;

/** As short as an agent writes it: `#Harbour Ops` is `harbour-ops`. */
export const slugOf = (name: string): string =>
  name
    .normalize("NFKC")
    .toLowerCase()
    .replaceAll(/[^\p{L}\p{N}]+/gu, "-")
    .replaceAll(/^-+|-+$/g, "")
    .slice(0, LONGEST)
    .replace(/-+$/, "");

/** A name for a place that no other of its thread has. */
export function freeName(wanted: string, taken: ReadonlyArray<string>): string {
  const slug = slugOf(wanted) || "chat";
  const used = new Set([...taken, NOBODY]);
  let name = slug;
  for (let count = 2; used.has(name); count += 1) {
    const end = `-${count}`;
    name = slug.slice(0, LONGEST - end.length).replace(/-+$/, "") + end;
  }
  return name;
}

/** The place that an agent means, which may write its name as people do. */
export const placeNamed = <Place extends { readonly name: string }>(
  places: ReadonlyArray<Place>,
  wanted: string,
): Place | undefined =>
  places.find(({ name }) => name === wanted) ?? places.find(({ name }) => name === slugOf(wanted));
