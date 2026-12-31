import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import type { Place } from "./place.ts";

/** What is known of a Loft that was installed on somebody's own computer. */
const ServiceConfig = Schema.fromJsonString(
  Schema.Struct({
    port: Schema.Int,
    /** Where the person's shell looks for programs. */
    path: Schema.String,
    /** A person has stopped it, and it stays so until they start it. */
    isStopped: Schema.Boolean,
  }),
);
export type ServiceConfig = typeof ServiceConfig.Type;
const decode = Schema.decodeEffect(ServiceConfig);
const encode = Schema.encodeEffect(ServiceConfig);

export const readConfig = Effect.fn("readConfig")(function* ({ config }: Pick<Place, "config">) {
  const fs = yield* FileSystem.FileSystem;
  return Option.getOrUndefined(yield* Effect.option(Effect.flatMap(fs.readFileString(config), (text) => decode(text))));
});

export const writeConfig = Effect.fn("writeConfig")(function* ({ config }: Pick<Place, "config">, now: ServiceConfig) {
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${config}.new`, yield* Effect.orDie(encode(now)), { mode: 0o600 });
  yield* fs.rename(`${config}.new`, config);
});
