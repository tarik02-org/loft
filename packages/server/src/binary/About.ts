import * as Schema from "effect/Schema";

/** What a binary knows of the bundle in it. The build writes it. */
export const About = Schema.fromJsonString(
  Schema.Struct({
    /** Of its content, so that no two bundles share a folder. */
    id: Schema.String,
    version: Schema.String,
    /** As the bundle says it: the time of its commit. */
    built: Schema.DateTimeUtcFromString,
  }),
);
