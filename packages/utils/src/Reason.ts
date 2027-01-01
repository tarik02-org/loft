import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";

/** Why something was not done, as a person reads it. */
export interface Reason {
  readonly message: string;
}

/** A reason that catchReason can name, still a string on the wire. */
export const taggedReason = <const T extends string>(tag: T) =>
  Schema.Literal(tag).pipe(
    Schema.decodeTo(
      Schema.Struct({ _tag: Schema.Literal(tag) }),
      SchemaTransformation.transform({
        decode: (_tag) => ({ _tag }),
        encode: (reason) => reason._tag,
      }),
    ),
  );
