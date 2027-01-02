import { linesOf } from "@loft/domain/changes";
import type { Lines, Loaded } from "@loft/domain/changes";
import type { ChangedFile } from "@loft/domain/Repository";
import * as Plural from "@loft/utils/Plural";

import { testsHidden } from "./changesView.ts";

/** Changed files of which a person sees no lines, though they have not put them away themselves. */
export interface LeftOut {
  readonly says: string;
  /** Nothing if nobody knows them. */
  readonly lines: Lines | undefined;
}

type Counted = ReadonlyMap<string, Loaded>;

const sumOf = (files: ReadonlyArray<ChangedFile>, loaded: Counted): Lines | undefined => {
  const all = files.flatMap((file) => linesOf(file, loaded.get(file.path)) ?? []);
  return all.length === 0
    ? undefined
    : {
        added: all.reduce((sum, { added }) => sum + added, 0),
        removed: all.reduce((sum, { removed }) => sum + removed, 0),
      };
};
const sizeOf = (lines: Lines | undefined) => (lines === undefined ? 0 : lines.added + lines.removed);

const foldedAs = (files: ReadonlyArray<ChangedFile>) => {
  const [kind] = files.map(({ folds }) => folds);
  const isNamed = (kind === "generated" || kind === "vendored") && files.every(({ folds }) => folds === kind);
  return `${isNamed ? `${files.length} ${kind}` : Plural.count(files.length, "file")} folded`;
};

interface Given {
  readonly all: ReadonlyArray<ChangedFile>;
  /** Those of them that are not hidden. */
  readonly shown: ReadonlyArray<ChangedFile>;
  /** Those that are folded because nobody has to read them. */
  readonly folded: ReadonlyArray<ChangedFile>;
  readonly loaded: Counted;
}

export const leftOutOf = ({ all, shown, folded, loaded }: Given) => {
  const paths = new Set(shown.map(({ path }) => path));
  const hidden = all.filter(({ path }) => !paths.has(path));
  const say = (files: ReadonlyArray<ChangedFile>, says: string): LeftOut | undefined =>
    files.length === 0 ? undefined : { says, lines: sumOf(files, loaded) };
  const total = sizeOf(sumOf(all, loaded));
  const seen = total - sizeOf(sumOf([...hidden, ...folded], loaded));
  return {
    hidden: say(hidden, testsHidden(hidden.length)),
    folded: say(folded, foldedAs(folded)),
    /** Set where less than a tenth of the change is to be seen. */
    warning:
      seen * 10 >= total
        ? undefined
        : seen === 0
          ? "No changed lines are shown"
          : `Only ${seen} of ${total} changed lines are shown`,
  };
};
