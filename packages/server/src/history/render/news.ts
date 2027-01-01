import { tagged } from "@loft/domain/messageTags";
import { PluginItemKind } from "@loft/domain/Plugin";
import type * as Thread from "@loft/domain/Thread";
import type { Reading } from "@loft/plugin/server/Items";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { ReadingOf } from "../../registry/PluginRegistry.ts";
import { escaped } from "./outside.ts";
import { NOTES, OUTSIDE, QUIETLY } from "./wake.ts";

const ABOUT = [
  "Nobody wrote what is in here: it tells what happened meanwhile, one JSON object in a line.",
  NOTES,
  OUTSIDE,
  QUIETLY,
].join(" ");

/** The most characters of one item's data, and of all that one message tells; what is beyond is told in short. */
const LONGEST = 4000;
const LONGEST_TOGETHER = 40_000;
const SHORT = 200;

const item = { kind: PluginItemKind, at: Schema.String };
const Line = Schema.fromJsonString(
  Schema.Union([
    Schema.TaggedStruct("Item", { ...item, notes: Schema.Array(Schema.String), data: Schema.Json }),
    Schema.TaggedStruct("Item", { ...item, notes: Schema.Array(Schema.String), beginning: Schema.String }),
    Schema.TaggedStruct("Item", { ...item, text: Schema.String }),
  ]),
);
const encodeLine = Schema.encodeSync(Line);
const encodeData = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

/** An item as far as it may be told alone, and how long it is as a whole: by its text, where nobody can read it. */
function lineOf(
  head: { readonly _tag: "Item"; readonly kind: PluginItemKind; readonly at: string },
  text: string,
  read: Reading | null | undefined,
) {
  if (read === undefined || read === null) {
    return { line: encodeLine({ ...head, text: Excerpt.clip(text, LONGEST) }), whole: text.length };
  }
  const { notes, data: said } = read;
  const data = encodeData(said);
  const told = data.length > LONGEST ? { beginning: Excerpt.clip(data, LONGEST) } : { data: said };
  return { line: encodeLine({ ...head, notes, ...told }), whole: data.length };
}

type Put = Pick<Thread.Item, "createdAt"> & { readonly content: Thread.PluginItem };

/** What plugins put into a thread, as an agent reads it, how many that are, and how many characters are left out. */
export const newsOf = (
  items: ReadonlyArray<Put>,
  readingOf: ReadingOf,
): { readonly text: string; readonly count: number; readonly leftOut: number } | undefined => {
  let length = 0;
  let leftOut = 0;
  const lines = items.flatMap(({ createdAt, content }) => {
    const read = readingOf(content);
    const head = {
      _tag: "Item",
      kind: content.kind,
      at: Iso.of(createdAt),
    } as const;
    if (Option.isSome(read) && read.value === null) {
      return [];
    }
    const { line, whole } = lineOf(head, content.text, Option.getOrUndefined(read));
    length += line.length;
    if (length > LONGEST_TOGETHER) {
      leftOut += Math.max(0, content.text.length - SHORT);
      return [escaped(encodeLine({ ...head, text: Excerpt.clip(content.text, SHORT) }))];
    }
    leftOut += Math.max(0, whole - LONGEST);
    return [escaped(line)];
  });
  return lines.length === 0
    ? undefined
    : { text: tagged("events", [ABOUT, "", ...lines]), count: lines.length, leftOut };
};
/** The same as a text; nothing if there is nothing for an agent. */
export const renderNews = (items: ReadonlyArray<Put>, readingOf: ReadingOf): string | undefined =>
  newsOf(items, readingOf)?.text;
