import { BuildSource } from "@loft/domain/Update";
import * as Schema from "effect/Schema";

/** What a bundle says of itself, in the file `NAME` at its top. */
export const BundleAbout = Schema.fromJsonString(
  Schema.Struct({
    version: Schema.String,
    /** The time of its commit. Of two nightlies of one day, the versions do not say which one is newer. */
    built: Schema.DateTimeUtcFromString,
    ...BuildSource.fields,
    /** Made by CI to be signed: it takes no newer version that is not signed too. */
    isSigned: Schema.optionalKey(Schema.Boolean),
    /** All that change its database, by their names. */
    migrations: Schema.Array(Schema.String),
  }),
);
export const NAME = "about.json";
