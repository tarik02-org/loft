import { callCost } from "@loft/domain/Model";
import type { Price } from "@loft/domain/Model";
import type { Ended } from "@loft/plugin/server/Threads";

import { ASIDE, INSTRUCTIONS, lastOf } from "./wording.ts";

/** What either answers, in tokens. */
const ANSWER = 100;
/** Letters of a token, about. */
const LETTERS = 4;
const tokensIn = (...texts: ReadonlyArray<string>) => texts.join("").length / LETTERS;

/**
 * Whether it costs less to ask within the conversation, which is read from what the provider keeps, than to give a small
 * model the last of it. Within a long one it costs many times as much, for words that mostly nobody takes. Where a price
 * is not known, it does not.
 */
export const isCheaperInside = (
  { asked, answered, aside }: Pick<Ended, "answered" | "asked"> & { readonly aside: NonNullable<Ended["aside"]> },
  small: Price | null,
): boolean => {
  const { size, price } = aside;
  if (size === null || price === null || small === null) {
    return false;
  }
  const told = { cacheRead: 0, cacheWrite: 0, output: ANSWER };
  return (
    callCost({ ...told, cacheRead: size, input: tokensIn(ASIDE) }, price) <
    callCost({ ...told, input: tokensIn(INSTRUCTIONS, lastOf({ asked, answered })) }, small)
  );
};
