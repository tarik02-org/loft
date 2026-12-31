import type { SaveDraftValue } from "@loft/domain/Draft";
import { markOf, othersIn, textOfOthers, withOther } from "@loft/domain/View";

/** A draft as it is stored: JSON as text, and `null` for what is not there. */
export interface Kept {
  readonly value: string | null;
  readonly others: string | null;
}
/** What a page says of one: either value, or both. */
export interface Said {
  readonly value?: Pick<SaveDraftValue, "value" | "known">;
  readonly others?: Pick<SaveDraftValue, "value">;
}

/**
 * What a draft becomes by what a page says. One that was written elsewhere too is kept beside it, unless it is not there
 * any more: what is written then is all there is. And where one goes, the last of the others takes its place.
 */
export function settled(now: Kept, said: Said, isLast: boolean): Kept {
  const others = othersIn(said.others === undefined ? now.others : said.others.value);
  const wanted = said.value === undefined ? now.value : said.value.value;
  const isOfOthers =
    said.value?.known !== undefined &&
    now.value !== null &&
    now.value !== wanted &&
    !said.value.known.includes(markOf(now.value));
  // Whoever sent or removed it did not mean what they had not seen.
  const stays = isOfOthers && (isLast || wanted === null);
  const value = stays ? now.value : wanted;
  const aside = isOfOthers ? (stays ? wanted : now.value) : null;
  const all = aside === null ? others : withOther(others, aside);
  const left = value === null ? all.slice(0, -1) : all;
  return { value: value ?? all.at(-1) ?? null, others: left.length === 0 ? null : textOfOthers(left) };
}
