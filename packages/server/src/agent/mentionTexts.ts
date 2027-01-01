import { SAID_BY } from "@loft/domain/Citation";
import { mentionHref, renderMention } from "@loft/domain/Mention";
import type { MentionKind } from "@loft/domain/Mention";
import type { Project } from "@loft/domain/Project";
import type { Reference } from "@loft/domain/Reference";
import type { Item, Thread } from "@loft/domain/Thread";
import { inLine, setOff } from "@loft/domain/setOff";
import * as Iso from "@loft/utils/Iso";
import * as TerminalText from "@loft/utils/TerminalText";

import type { ReadingOf } from "../registry/PluginRegistry.ts";
import { aroundText, itemsRead } from "./readAround.ts";
import { threadText, wholeAt } from "./threadText.ts";

/** What `read_mention` says of threads and projects, to an agent and to a program outside alike. */

/** Items on each side of a message that is spoken of. */
export const AROUND = 3;

export const wholeText = (
  { title, state }: Pick<Thread, "title" | "state">,
  /** How it stands, in lines. */
  standing: ReadonlyArray<string>,
  items: ReadonlyArray<Item>,
  readingOf: ReadingOf,
): string =>
  [
    `# Thread: ${inLine(title)} (${state})`,
    ...(standing.length === 0 ? [] : [standing.join("\n")]),
    threadText(items, readingOf),
  ].join("\n\n");

export const saidText = (
  { id, title }: Pick<Thread, "id" | "title">,
  { position, words, who, at, way = [] }: Reference,
  items: ReadonlyArray<Item>,
  readingOf: ReadingOf,
): string =>
  [
    `# Said in the thread: ${inLine(title)} (${mentionHref({ kind: "thread", id })})`,
    `At position ${position}, ${SAID_BY[who]}, ${Iso.minute(at)}:`,
    setOff(TerminalText.tail(words, wholeAt(position))),
    ...(way.length === 0
      ? []
      : [
          [
            "The words came there by:",
            ...way.map(
              (step) =>
                `- ${renderMention({ kind: "message", id: step.id, label: step.title })}, ${SAID_BY[step.who]}, ${Iso.minute(step.at)}`,
            ),
          ].join("\n"),
        ]),
    "# Around it",
    ...aroundText(itemsRead(items, position, readingOf)),
  ].join("\n\n");

const linked = (kind: MentionKind, all: ReadonlyArray<{ readonly id: string; readonly name: string }>) =>
  all.map(({ id, name }) => `- ${renderMention({ kind, id, label: name })}`);

/** The threads of a project and the projects inside it, by their links. */
export const insideText = (
  talks: ReadonlyArray<Pick<Thread, "id" | "title">>,
  inside: ReadonlyArray<Pick<Project, "id" | "name">>,
): ReadonlyArray<string> => [
  ...(talks.length === 0
    ? []
    : [
        [
          "Threads:",
          ...linked(
            "thread",
            talks.map(({ id, title }) => ({ id, name: title })),
          ),
        ].join("\n"),
      ]),
  ...(inside.length === 0 ? [] : [["Projects inside:", ...linked("project", inside)].join("\n")]),
];
