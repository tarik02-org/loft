import type { KeptFor } from "@loft/domain/ProjectMove";
import * as Plural from "@loft/utils/Plural";

/** `a, b and c` */
export const listed = (parts: ReadonlyArray<string>): string =>
  parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;

/** How much is kept of each kind for all of these together: `3 memories`. */
export const keptInWords = (kept: ReadonlyArray<KeptFor>): ReadonlyArray<string> =>
  [...Map.groupBy(kept, ({ several }) => several)].map(([several, all]) =>
    Plural.count(
      all.reduce((sum, { count }) => sum + count, 0),
      all[0]?.one ?? several,
      several,
    ),
  );
