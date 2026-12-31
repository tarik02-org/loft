import { useWantedLines } from "@loft/plugin/kit/lineComments";

import { changesOf } from "../client/changesOf.ts";
import type { ItemRef } from "../contract/Forge.ts";
import { mentionOf } from "../mention.ts";

/** Whether somebody is led to lines of it. */
export const useAreLinesWanted = (ref: ItemRef): boolean => useWantedLines(changesOf(mentionOf(ref), "")) !== undefined;
