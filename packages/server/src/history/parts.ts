import { storable } from "@loft/database/storable";
import { isList, isObject, putParts, under } from "@loft/domain/itemParts";
import { ItemContent } from "@loft/domain/Thread";
import type { PartContent } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Above so many characters a text or a list is kept apart, and the head has as many of its first ones. */
const LONGEST = 4000;
const KEPT = 1000;

const FILES_OF_QUOTED = /\/citations\/\d+\/files$/;
/** Lists that a row is drawn from: the head has all of them, with their own long texts cut. */
const DRAWN: ReadonlySet<string> = new Set([
  "/toolCalls",
  "/attachments",
  "/cards",
  "/captures",
  "/citations",
  "/along/attachments",
  "/along/captures",
  "/along/citations",
  "/lineComments",
  "/folders",
  "/tickets",
  "/happenings",
]);

export interface Part {
  readonly path: string;
  readonly mediaType: "text/plain" | "application/json";
  readonly bytes: Uint8Array;
}

interface Folded {
  readonly head: Schema.Json;
  readonly parts: ReadonlyArray<Part>;
}

const encodeText = (text: string) => new TextEncoder().encode(text);
/** Parts are UTF-8, texts and JSON alike. */
export const textOf = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));
const decodeJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Json));
const encodeContent = Schema.encodeEffect(Schema.fromJsonString(ItemContent));
const decodeHead = Schema.decodeUnknownEffect(Schema.Json);
const decodeContent = Schema.decodeUnknownEffect(ItemContent);

const foldAt = (value: Schema.Json, path: string): Folded => {
  if (typeof value === "string") {
    return value.length > LONGEST
      ? {
          head: storable(value.slice(0, KEPT)),
          parts: [{ path, mediaType: "text/plain", bytes: encodeText(value) }],
        }
      : { head: storable(value), parts: [] };
  }
  if (isList(value)) {
    const each = value.map((one, index) => foldAt(one, under(path, index)));
    const heads = each.map(({ head }) => head);
    if (DRAWN.has(path) || FILES_OF_QUOTED.test(path) || encodeJson(heads).length <= LONGEST) {
      return { head: heads, parts: each.flatMap(({ parts }) => parts) };
    }
    let length = 0;
    const first = heads.filter((head) => {
      length += encodeJson(head).length;
      return length <= LONGEST;
    });
    return { head: first, parts: [{ path, mediaType: "application/json", bytes: encodeText(encodeJson(value)) }] };
  }
  if (isObject(value)) {
    const each = Object.entries(value).map(([key, one]) => [key, foldAt(one, under(path, key))] as const);
    return {
      head: Object.fromEntries(each.map(([key, { head }]) => [storable(key), head])),
      parts: each.flatMap(([, { parts }]) => parts),
    };
  }
  return { head: value, parts: [] };
};

/** An item as it is stored: a small head, and its long parts. It looks at the form of the data and at no kind. */
export const fold = Effect.fnUntraced(function* (content: ItemContent) {
  const { head, parts } = foldAt(decodeJson(yield* encodeContent(content)), "");
  return { head: encodeJson(head), parts };
});

/** The whole item again. */
export const unfold = Effect.fnUntraced(function* (head: unknown, parts: ReadonlyMap<string, PartContent>) {
  return yield* decodeContent(parts.size === 0 ? head : putParts(yield* decodeHead(head), parts));
});
