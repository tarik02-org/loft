import type { OutlinedMessage } from "@loft/domain/Outline";
import type { ItemHead } from "@loft/domain/Thread";

import type { ThreadView } from "#/thread/threadView.ts";

const isMessage = ({ content }: ItemHead) => content._tag === "User";

/** By what another outline is known: another version, another message, or the end of an answer. Not by each word of it. */
export function outlineState({ branchId, turns }: Pick<ThreadView, "branchId" | "turns">): string | undefined {
  if (branchId === undefined) {
    return undefined;
  }
  const message = turns.findLast(({ items }) => items.some(isMessage))?.items.findLast(isMessage);
  return [branchId, message?.position, turns.at(-1)?.endedAt].join(" ");
}

/**
 * What stands beside a conversation for somebody to find their way: what people wrote, and what else the agent was asked
 * to do. What it was only told as it worked, or by a plugin, belongs to the one before.
 */
export function landmarks(messages: ReadonlyArray<OutlinedMessage>): ReadonlyArray<OutlinedMessage> {
  const all: Array<OutlinedMessage> = [];
  for (const message of messages) {
    const last = all.at(-1);
    if (message.who === "person" || (message.beginsTurn && message.who !== "plugin")) {
      all.push(message);
    } else if (last !== undefined && message.answer !== "") {
      all[all.length - 1] = { ...last, answer: message.answer };
    }
  }
  return all;
}

/** The first and the last message of which something is in sight, itself or what came of it: what is, is between two positions. */
export function inSightOf(
  messages: ReadonlyArray<OutlinedMessage>,
  from: number,
  to: number,
): readonly [first: number, last: number] {
  const indexAt = (at: number) => messages.findLastIndex(({ position }) => position <= at);
  return [Math.max(0, indexAt(from)), indexAt(to)];
}
