import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

/** Which Loft a program has in it, beside that program. */
export const ProgramAbout = Schema.fromJsonString(
  Schema.Struct({ version: Schema.String, built: Schema.DateTimeUtcFromString }),
);
export type ProgramAbout = typeof ProgramAbout.Type;

const decodeAbout = Schema.decodeEffect(ProgramAbout);

export const readAbout = (fs: FileSystem.FileSystem, file: string) =>
  Effect.map(Effect.option(Effect.flatMap(fs.readFileString(file), decodeAbout)), Option.getOrUndefined);
