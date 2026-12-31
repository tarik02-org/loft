import { useContext } from "react";

import type { LineComments, WantedLines } from "../client/lineComments.ts";
import { LinesContext } from "../host/contexts.ts";
import { missing } from "../host/missing.ts";

export interface Lines {
  /** What is said of lines of changes, see `useCommenting`. */
  readonly comments: LineComments;
  /** Those that somebody was led to. */
  readonly wanted: WantedLines;
}

/** For components that show changes in a project. */
export const useLines = (): Lines => useContext(LinesContext) ?? missing();
