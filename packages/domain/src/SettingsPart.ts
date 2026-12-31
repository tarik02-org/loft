/** A section of the settings, or a single setting: what it is called, and what the search finds it by. */
export interface SettingsPart {
  /** What a link shows it by. That of a thing that somebody has is its own key. */
  readonly id: string;
  readonly title: string;
  /** One short sentence. */
  readonly description?: string;
  /** What else people call it. */
  readonly words?: string;
}

type Said = Omit<SettingsPart, "id">;

/** Names of parts and keys of things are in one address, and no key begins with this. */
const PREFIX = "part:";

/** The `id` of a part, for a link from where the page itself is not loaded. */
export const partId = (name: string): string => `${PREFIX}${name}`;

/** Names the parts of a page, once for what is shown and what is found. */
export const settingsParts = <Name extends string>(
  parts: Readonly<Record<Name, Said>>,
): Readonly<Record<Name, SettingsPart>> =>
  // SAFETY: it has the keys of `parts`, each with its own part.
  Object.fromEntries(
    Object.entries<Said>(parts).map(([name, part]) => [name, { id: partId(name), ...part }]),
  ) as Record<Name, SettingsPart>;
