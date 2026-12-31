import { loadedWith } from "@loft/domain/patch";
import { processFile } from "@pierre/diffs";

export const loadedFrom = loadedWith(processFile);
