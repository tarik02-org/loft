import * as Plural from "@loft/utils/Plural";

import { showHidden } from "./hiddenText.ts";
import { NOBODY, repliesIn } from "./replies.ts";
import type { Reply, Said } from "./replies.ts";
import { replaceTags } from "./writtenTags.ts";

/** No name is known here: the thread asks the service for it. */
const withMentionedIds = (text: string, isWhole: boolean): string =>
  replaceTags(
    text,
    "mention",
    (attributes) => {
      const id = attributes.get("id")?.trim() ?? "";
      return id === "" ? "" : `@${id}`;
    },
    { isWhole },
  );

const wordsOf = (one: Said, isWhole: boolean): string =>
  one._tag === "Words" ? one.text : one.to === NOBODY ? "" : withMentionedIds(one.text, isWhole || one.isClosed);

/** What is done without a word, as the thread says it. */
function deedOf({ to, reaction, forwards }: Reply): string {
  if (to === NOBODY) {
    return "No reply needed";
  }
  if (reaction !== undefined) {
    return `${reaction.isBack ? "Takes back" : "Reacts"} ${showHidden(reaction.emoji)}`.trimEnd();
  }
  return forwards === undefined ? "" : `Forwards ${Plural.count(forwards.length, "message")}`;
}

/**
 * What an agent wrote as one text without the tags of its replies, for where there is room for a few words of it. It is
 * taken before such a text is cut, and `isWhole` is false for what was cut or broken off already. Empty if it says
 * nothing. What an agent is to read stays as it was written.
 */
export function wordsSaid(text: string, isWhole = true): string {
  const parts = repliesIn(text, isWhole);
  const words = parts.map((one) => wordsOf(one, isWhole).trim()).filter((one) => one !== "");
  if (words.length > 0) {
    return words.join("\n\n");
  }
  const deeds = parts.flatMap((one) => (one._tag === "Reply" ? [deedOf(one)] : [])).filter((one) => one !== "");
  return [...new Set(deeds)].join(" · ");
}
