import { endingWords, nextWords } from "@loft/client/projects/markWords";
import type { Ending } from "@loft/client/projects/threadList";
import { useNow } from "@loft/ui/useNow";

/** What becomes of a project whose work is done. It counts by itself, so nothing around it is drawn for that. */
export const EndingWords = ({ ending }: { readonly ending: Ending }) => endingWords(ending, useNow());

export const NextWords = ({ ending }: { readonly ending: Ending }) => nextWords(ending, useNow());
