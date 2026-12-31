import { Speed } from "@loft/domain/Model";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import * as SchemaGetter from "effect/SchemaGetter";

/** A normal speed in a column and no speed in an older saved choice mean the same thing. */
export const StoredSpeed = Schema.optionalKey(Speed).pipe(
  Schema.decode({
    decode: SchemaGetter.transformOptional(Option.filter((speed: Speed) => speed !== "normal")),
    encode: SchemaGetter.passthrough(),
  }),
);
