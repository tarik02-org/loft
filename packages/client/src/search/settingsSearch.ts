import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import * as SearchWords from "@loft/utils/SearchWords";

/** Something in the settings that the search leads to. */
export interface SettingsFound {
  /** One among all. */
  readonly id: string;
  readonly kind: "page" | "part" | "thing";
  /** The name of the page that it is on. */
  readonly page: SettingsPageId;
  /** What is marked there. */
  readonly row?: string;
  readonly title: string;
  /** Where it is, for people. */
  readonly place: string;
  /** What else it is found by. */
  readonly words: string;
  /** For what is done at once, and leads nowhere. */
  readonly run?: () => void;
}

const KINDS = ["page", "part", "thing"] as const satisfies ReadonlyArray<SettingsFound["kind"]>;

/**
 * Those that have all words of a query, the best first. What the place is called
 * counts too, but not alone: a page has too many things to list them all for its name.
 */
export function findSettings<Entry extends SettingsFound>(
  entries: ReadonlyArray<Entry>,
  query: string,
): ReadonlyArray<Entry> {
  const words = SearchWords.of(query);
  if (words.length === 0) {
    return [];
  }
  return entries
    .flatMap((entry) => {
      const { title } = entry;
      const own = `${title}\n${entry.words}`;
      return SearchWords.areIn(`${own}\n${entry.place}`, words) && SearchWords.isAnyIn(own, words)
        ? // One that is found by its other words alone comes after all.
          [{ entry, rank: SearchWords.rankOf(title, query) + (SearchWords.areIn(title, words) ? 0 : 1) }]
        : [];
    })
    .toSorted((one, other) => one.rank - other.rank || KINDS.indexOf(one.entry.kind) - KINDS.indexOf(other.entry.kind))
    .map(({ entry }) => entry);
}
