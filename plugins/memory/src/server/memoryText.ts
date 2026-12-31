import { SAID_BY } from "@loft/domain/Citation";
import { mentionHref } from "@loft/domain/Mention";
import type * as Thread from "@loft/domain/Thread";
import { showHidden, withoutHidden } from "@loft/domain/hiddenText";
import { comparable } from "@loft/domain/quotes";
import { inLine, setOff } from "@loft/domain/setOff";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";

import type { Memory, MemoryStep, Origin as Why } from "../Memory.ts";
import type { Reach } from "./Memories.ts";
import { placeName } from "./prompt.ts";

// What agents read of memories, and of what they did with them.

/** Of the reasons for a memory, and of the words that one is about. */
const MOST_ORIGINS = 10;
const LONGEST_WORDS = 300;

/**
 * A reason, with its place if that is in a thread that the agent may read. Of any other place nothing is said, not even
 * that there is one: a global memory may be from another zone.
 */
function originLines({ text, reference, isQuoted }: Why, isReadable: (id: Thread.ThreadId) => boolean) {
  if (reference === null || !isReadable(reference.threadId)) {
    return [`- ${showHidden(Excerpt.line(text))}`];
  }
  const { threadId, position, words, who, at } = reference;
  const said = Excerpt.line(withoutHidden(words));
  const isThere = said === "" || comparable(text).text.includes(comparable(said).text);
  const where = `position ${position} of ${mentionHref({ kind: "thread", id: threadId })}, ${SAID_BY[who]}, ${Iso.minute(at)}`;
  return [
    `- ${showHidden(Excerpt.line(text))}`,
    `  ${isQuoted ? "From" : "An agent's own words, as it answered"} ${where}${isThere ? "" : `: ${inLine(Excerpt.counted(said, LONGEST_WORDS))}`}`,
  ];
}

function originsOf(origins: Memory["origins"], isReadable: (id: Thread.ThreadId) => boolean): ReadonlyArray<string> {
  if (origins.length === 0) {
    return [];
  }
  const shown = origins.slice(-MOST_ORIGINS).flatMap((origin) => originLines(origin, isReadable));
  const isPlaced = origins.some(({ reference }) => reference !== null && isReadable(reference.threadId));
  return [
    "",
    isPlaced ? "Origin (read around a position with `read_thread`):" : "Origin:",
    ...(origins.length > MOST_ORIGINS ? [`- ${origins.length - MOST_ORIGINS} earlier ones`] : []),
    ...shown,
  ];
}

export const rendered = (memory: Memory, reach: Reach, isReadable: (id: Thread.ThreadId) => boolean): string =>
  [
    `## ${memory.name} [${placeName(memory, reach)}]`,
    [
      `id: ${memory.id}`,
      `version: ${memory.version}`,
      `type: ${memory.type}`,
      ...(memory.isPinned ? ["pinned"] : []),
      `written by ${memory.isByAgent ? "an agent" : "the person"} at ${Iso.of(memory.changedAt)}`,
      `read ${memory.readCount} times before`,
    ].join(", "),
    setOff(memory.description),
    "",
    setOff(memory.body),
    ...originsOf(memory.origins, isReadable),
  ].join("\n");

const DID = { made: "Saved", changed: "Changed", merged: "Merged away", deleted: "Deleted" } as const;
const didOf = ({ before, after, mergedInto }: MemoryStep) =>
  before === null ? DID.made : after !== null ? DID.changed : mergedInto === null ? DID.deleted : DID.merged;
export const summed = (steps: ReadonlyArray<MemoryStep>, reach: Reach): string =>
  steps
    .map((step) => {
      const state = step.after ?? step.before;
      return `${didOf(step)}: [${placeName(state, reach)}] ${state.name}${step.after === null ? "" : `, id ${step.memoryId}, version ${step.after.version}`}`;
    })
    .join("\n");
