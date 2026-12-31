import * as Schema from "effect/Schema";

/** Which Loft a program has in it, beside that program. */
export const ProgramAbout = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, built: Schema.DateTimeUtcFromString }),
);
export type ProgramAbout = typeof ProgramAbout.Type;
