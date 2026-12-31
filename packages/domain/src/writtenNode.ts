import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { MentionKind, mentionsIn, renderMention } from "./Mention.ts";
import type { Mention } from "./Mention.ts";
import { PluginId } from "./Plugin.ts";

/**
 * A part of a message that is being written, as its draft is kept: a paragraph, a list, a text with its marks. It has the
 * form that Tiptap gives a document in the page, and all apps read and write the same.
 */
export interface WrittenNode {
  type?: string;
  attrs?: Record<string, Schema.Json>;
  content?: Array<WrittenNode>;
  marks?: Array<{ type: string; attrs?: Record<string, Schema.Json> }>;
  text?: string;
  [key: string]: Schema.Json;
}

type Attributes = Readonly<Record<string, unknown>>;
/** The same from anywhere, such as from a draft or from the editor of the page. */
export interface ReadNode {
  readonly type?: string | undefined;
  readonly attrs?: Attributes | undefined;
  readonly content?: ReadonlyArray<ReadNode> | undefined;
  readonly marks?: ReadonlyArray<{ readonly type: string; readonly attrs?: Attributes | undefined }> | undefined;
  readonly text?: string | undefined;
}

// A mention keeps its fields as the attributes of its node.

export const MENTION = "mention";

export const mentionContent = (mention: Mention): WrittenNode => ({
  type: MENTION,
  attrs: {
    plugin: mention.plugin ?? null,
    kind: mention.kind,
    id: mention.id,
    label: mention.label,
  },
});

const named = { id: Schema.String, label: Schema.String };
const decodeOwn = Schema.decodeUnknownOption(Schema.Struct({ ...named, kind: MentionKind }));
const decodeOfPlugin = Schema.decodeUnknownOption(Schema.Struct({ ...named, plugin: PluginId, kind: Schema.String }));

/** Nothing for one of what Loft does not know: a draft is kept as it was, and may be of another version. */
export function mentionIn(attrs: Attributes): Mention | undefined {
  const mention: Option.Option<Mention> = (attrs["plugin"] ?? null) === null ? decodeOwn(attrs) : decodeOfPlugin(attrs);
  // Whether its ID is one of its kind is told by the link that it is sent as.
  return Option.getOrUndefined(Option.filter(mention, (one) => mentionsIn(renderMention(one)).length > 0));
}

/** What it is called, also where that is all there is of it. */
export const labelIn = ({ label }: Attributes): string => (typeof label === "string" ? label : "");
