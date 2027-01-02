import { repositoryOf } from "@loft/domain/Repository";
import { LONGEST_WORD, MOST_WORDS } from "@loft/domain/speech";
import * as Excerpt from "@loft/utils/Excerpt";
import * as PosixPath from "@loft/utils/PosixPath";

/** In characters, of all together: services take a few hundred tokens. */
const MOST_CHARACTERS = 1500;

interface NamesOf {
  /** What the person has set, of the widest place first. */
  readonly words: ReadonlyArray<string>;
  readonly branches: ReadonlyArray<string>;
  readonly project: string | undefined;
  readonly thread: string | undefined;
  /** Their addresses. */
  readonly repositories: ReadonlyArray<string>;
}

/** Nobody says who has it. */
const repositoryName = (remote: string) => PosixPath.name(repositoryOf(remote) ?? remote);

/** What may come up in what somebody says there, the likeliest first, and no more than a service takes. */
export const namesFor = ({ words, branches, project, thread, repositories }: NamesOf): ReadonlyArray<string> => {
  const all = [
    ...words.toReversed(),
    ...branches,
    ...[project, thread].filter((name) => name !== undefined),
    ...repositories.map(repositoryName),
  ].map((name) => Excerpt.clip(Excerpt.line(name), LONGEST_WORD).trim());
  let left = MOST_CHARACTERS;
  return [...new Set(all)]
    .filter((name) => name !== "")
    .slice(0, MOST_WORDS)
    .filter((name) => {
      left -= name.length;
      return left >= 0;
    });
};
