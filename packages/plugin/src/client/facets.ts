// What a person can narrow a list down by: all of it is known of what is in the list, and nobody is asked.

export interface FacetValue {
  readonly id: string;
  readonly name: string;
}

/** Something that is said of what is in a list, such as how the checks of a pull request are. */
export interface Facet<One> {
  /** Without a space. */
  readonly id: string;
  readonly name: string;
  /** Those that there can be. Without it, those that there are. */
  readonly all?: ReadonlyArray<FacetValue>;
  readonly of: (one: One) => ReadonlyArray<FacetValue>;
  /** What a value is called that nothing in the list has now, for IDs that say nothing. Nothing for one that is gone. */
  readonly called?: (id: string) => string | undefined;
}

/** For what has one of a few values, by its ID. */
export const among =
  (all: ReadonlyArray<FacetValue>) =>
  (id: string | null): ReadonlyArray<FacetValue> =>
    all.filter((one) => one.id === id);
/** For what is known by its name alone. */
export const named = (name: string): FacetValue => ({ id: name, name });

/** How a chosen one is kept. */
export const chosenAs = (facet: string, value: string): string => `${facet} ${value}`;
export const facetOf = (chosen: string): string => chosen.slice(0, chosen.indexOf(" "));
export const valueOf = (chosen: string): string => chosen.slice(chosen.indexOf(" ") + 1);

/** Whether it has one of what was chosen, for each thing that something was chosen of. */
export const fits = <One>(facets: ReadonlyArray<Facet<One>>, one: One, chosen: ReadonlyArray<string>): boolean =>
  [...Map.groupBy(chosen, facetOf)].every(([id, wanted]) => {
    const facet = facets.find((other) => other.id === id);
    return facet === undefined || facet.of(one).some((value) => wanted.includes(chosenAs(id, value.id)));
  });

/** What was chosen, without values that are gone: nobody could tell what they were. */
export const stillThere = <One>(
  facets: ReadonlyArray<Facet<One>>,
  chosen: ReadonlyArray<string>,
): ReadonlyArray<string> =>
  chosen.filter((one) => {
    const { called } = facets.find(({ id }) => id === facetOf(one)) ?? {};
    return called === undefined || called(valueOf(one)) !== undefined;
  });

export interface FacetGroup {
  readonly heading: string;
  readonly options: ReadonlyArray<readonly [chosen: string, name: string]>;
}

/** What there is to choose from, for a list to choose in. What was chosen stays, also once nothing has it any more. */
export const groupsOf = <One>(
  facets: ReadonlyArray<Facet<One>>,
  items: ReadonlyArray<One>,
  chosen: ReadonlyArray<string>,
): ReadonlyArray<FacetGroup> =>
  facets.map(({ id, name, all, of, called }) => {
    const there = new Map((all ?? items.flatMap(of)).map((value) => [value.id, value.name]));
    for (const value of chosen.filter((one) => facetOf(one) === id).map(valueOf)) {
      there.set(value, there.get(value) ?? called?.(value) ?? value);
    }
    return { heading: name, options: Array.from(there, ([value, says]) => [chosenAs(id, value), says] as const) };
  });
