import { labelOf } from "@loft/domain/Citation";
import type { Along, Citation } from "@loft/domain/Citation";
import { FINISH_TOOL, ownCall } from "@loft/domain/OwnTool";
import { isNothingToTell } from "@loft/domain/quietEnd";
import * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import type { History } from "../history/History.ts";
import type { Telling } from "../history/told.ts";
import type { HandedOn } from "./Forwards.ts";

/** For an agent that asked, where it has nothing. */
const NOTHING_TOLD = "It had nothing to tell.";

interface LastWord {
  readonly state: Thread.ReportState;
  readonly text: string;
  /** What it quotes and hands on. */
  readonly handed?: HandedOn;
}

const handedIn = (within: ReadonlyArray<Citation> = [], along: Along = {}): { readonly handed?: HandedOn } => {
  const { citations = [], captures = [], attachments = [] } = along;
  // It may hand on what its text quotes too: that has its place there, and its files once.
  const apart = within.filter(({ id }) => !citations.some((one) => one.id === id));
  const files = [...attachments, ...apart.flatMap((one) => one.files ?? [])];
  return within.length + citations.length + captures.length + files.length === 0
    ? {}
    : {
        handed: {
          // What it quotes within its text has its place there.
          lines: citations
            .filter(({ id }) => !within.some((one) => one.id === id))
            .map(({ id, words, files: came = [] }) => ({
              kind: "message",
              id,
              label: labelOf(words === "" ? came.map(({ name }) => name).join(", ") : words),
              comment: "",
            })),
          citations: [...apart, ...citations],
          captures,
          attachments: files,
        },
      };
};

/**
 * The items as somebody with limits is told them, from which the last word can still be read: told is not what a call was
 * given, and that is how it ended.
 */
const asTold = (items: ReadonlyArray<Thread.Item>, told: ReadonlyArray<Thread.Item>): ReadonlyArray<Thread.Item> => {
  const calls = new Map(
    items.flatMap(({ position, content }) =>
      content._tag === "Assistant" ? [[position, content.toolCalls] as const] : [],
    ),
  );
  return told.map((item) =>
    item.content._tag === "Assistant"
      ? { ...item, content: { ...item.content, toolCalls: calls.get(item.position) ?? [] } }
      : item,
  );
};

/** What the agent of a thread gave as its answer, by `finish`, since something was said to it last. */
export function finishedIn(items: ReadonlyArray<Thread.Item>): LastWord | undefined {
  // After a restart it goes on with what it had.
  const since = items.findLastIndex(({ content }) => Thread.isMessage(content) && content._tag !== "Restart") + 1;
  const last = items.slice(since).map(({ content }) => content);
  const taken = new Map(
    last.flatMap((content) =>
      content._tag === "ToolResult" && content.name === FINISH_TOOL && !content.isError
        ? [[content.callId, content.along] as const]
        : [],
    ),
  );
  for (const content of last.toReversed()) {
    const calls = content._tag === "Assistant" ? content.toolCalls.filter(({ callId }) => taken.has(callId)) : [];
    const ended = calls.at(-1);
    const call = ended === undefined ? undefined : ownCall(ended.name, ended.arguments);
    if (content._tag === "Assistant" && ended !== undefined && call?.tool === "finish") {
      return {
        state: call.given.status === "blocked" ? "blocked" : "done",
        text: content.nothing === true ? NOTHING_TOLD : content.text,
        ...handedIn(content.citations, taken.get(ended.callId)),
      };
    }
  }
  return undefined;
}

/** What the agent of a thread said last, or why it said nothing, once its turn is over. */
export function lastWordOf(items: ReadonlyArray<Thread.Item>, failed: boolean): LastWord {
  // What Loft itself or a plugin says there, such as another model, is no word of its agent.
  const last = items
    .map(({ content }) => content)
    .findLast((content) => !Thread.isNote(content) && content._tag !== "Plugin");
  if (failed) {
    const end = items.at(-1)?.content;
    if (end?._tag === "Failure" && end.isFailover) {
      return { state: "failed", text: end.text };
    }
    const error = last?._tag === "Assistant" ? last.error : null;
    return { state: "failed", text: error ?? "It failed before it could answer." };
  }
  const finished = finishedIn(items);
  if (finished !== undefined) {
    return finished;
  }
  if (isNothingToTell(last)) {
    return { state: "done", text: NOTHING_TOLD };
  }
  return last?._tag === "Assistant" && last.error === null && last.toolCalls.length === 0 && last.text !== ""
    ? { state: "done", text: last.text, ...handedIn(last.citations) }
    : { state: "stopped", text: "It was stopped before it answered." };
}

export const lastAnswer = Effect.fnUntraced(function* (
  history: History["Service"],
  thread: Thread.Thread,
  tell: Telling,
) {
  const items = yield* history.itemsAfter(thread.id, 0);
  return lastWordOf(asTold(items, yield* tell(items)), thread.state === "failed");
});
