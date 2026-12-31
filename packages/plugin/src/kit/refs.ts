import type { RepositoryRefs } from "@loft/domain/Skill";
import * as SearchWords from "@loft/utils/SearchWords";

/** More are found by their names. */
const MOST_SHOWN = 100;

interface FoundRefs {
  readonly branches: ReadonlyArray<string>;
  readonly tags: ReadonlyArray<string>;
  readonly more: number;
}

/** The main branch first, unless somebody looks for another one. */
export function refsFound({ main, branches, tags }: RepositoryRefs, typed: string): FoundRefs {
  const words = SearchWords.of(typed);
  const [ofBranches, ofTags] = [
    branches.toSorted((one, other) => Number(other === main) - Number(one === main)),
    tags,
  ].map((names) => names.filter((name) => SearchWords.areIn(name, words)));
  const [first, last] = [ofBranches ?? [], ofTags ?? []];
  return {
    branches: first.slice(0, MOST_SHOWN),
    tags: last.slice(0, MOST_SHOWN),
    more: Math.max(0, first.length - MOST_SHOWN) + Math.max(0, last.length - MOST_SHOWN),
  };
}
