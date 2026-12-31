import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export interface AdfMark {
  readonly type: string;
  readonly attrs?: Readonly<Record<string, Schema.Json>>;
}

/** A part of a text in the Atlassian Document Format. */
export interface AdfNode {
  readonly type: string;
  readonly text?: string;
  readonly attrs?: Readonly<Record<string, Schema.Json>>;
  readonly marks?: ReadonlyArray<AdfMark>;
  readonly content?: ReadonlyArray<AdfNode>;
}

const Attributes = Schema.optionalKey(Schema.Record(Schema.String, Schema.Json));
export const AdfNode = Schema.Struct({
  type: Schema.String,
  text: Schema.optionalKey(Schema.String),
  attrs: Attributes,
  marks: Schema.optionalKey(Schema.Array(Schema.Struct({ type: Schema.String, attrs: Attributes }))),
  content: Schema.optionalKey(Schema.Array(Schema.suspend((): Schema.Codec<AdfNode> => AdfNode))),
});

const decodeNode = Schema.decodeUnknownOption(AdfNode);
/** A document, unless it is written in a way of its own. */
export const readAdf = (document: Schema.Json): AdfNode | undefined => Option.getOrUndefined(decodeNode(document));
