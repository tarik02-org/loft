import type { Outline } from "@loft/domain/Outline";
import { writerOf } from "@loft/domain/Speaker";
import type { ThreadId } from "@loft/domain/Thread";
import { wordsSaid } from "@loft/domain/wordsSaid";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";

import type { History } from "../history/History.ts";
import { OUTLINED } from "../history/ItemStore.ts";
import { markdownText } from "../search/markdownText.ts";

/** So many messages are in a page. */
const PAGE = 200;

const beginning = (text: string, longest: number) =>
  Excerpt.start(Excerpt.line(markdownText(text, { lineBreaks: true })), longest);

/** What is where in a thread: the last messages before a position, or of all without it. */
export const outlineOf = (
  history: Pick<History["Service"], "outline">,
  id: ThreadId,
  before = Number.MAX_SAFE_INTEGER,
) =>
  Effect.map(history.outline(id, before, PAGE + 1), (found): Outline => {
    const page = found.slice(0, PAGE).toReversed();
    return {
      after: found.length > PAGE ? (page[0]?.position ?? 1) - 1 : 0,
      messages: page.map(({ position, who, beginsTurn, text, answer }) => ({
        position,
        who: writerOf(who),
        beginsTurn,
        text: beginning(text, 160),
        answer: beginning(wordsSaid(answer, answer.length < OUTLINED), 320),
      })),
    };
  });
