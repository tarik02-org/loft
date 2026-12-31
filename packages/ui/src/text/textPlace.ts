import { createContext } from "react";

import type { NamedFile } from "@loft/utils/fileNames";

/** The file that a text is in, for what paths in it mean. */
export interface TextPlace {
  /** Where names of files in it are from. */
  readonly from: Pick<NamedFile, "at" | "from">;
  /** The file that a link leads to, as whoever opens it finds it. */
  readonly linked: (file: NamedFile) => NamedFile;
  /** The address of a picture beside it; nothing for one that cannot be shown. */
  readonly picture: (path: string) => string | undefined;
  /** Goes to a heading in it, or another part that has a name. */
  readonly goTo: (name: string) => void;
}
/** None in a message, which is in no folder. */
export const TextPlaceContext = createContext<TextPlace | undefined>(undefined);
