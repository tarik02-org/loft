import { EditedText } from "@loft/domain/FilePlace";
import * as Schema from "effect/Schema";

import { HostId } from "./Host.ts";

/** A file or a folder on a host, by its full path. */
export const onHost = { id: HostId, path: Schema.String.check(Schema.isPattern(/^\/[^\0]*$/)) };

const about = {
  size: Schema.Finite,
  /** In milliseconds since the epoch. */
  modifiedAt: Schema.Finite,
};
/** What is in a file there, as far as a person can read it as a text. */
export const HostFile = Schema.Union([
  Schema.TaggedStruct("Text", { ...about, text: Schema.String }),
  Schema.TaggedStruct("Other", { ...about, why: Schema.Literals(["folder", "large", "noText"]) }),
  /** There is none. */
  Schema.TaggedStruct("Gone", {}),
]);
export type HostFile = typeof HostFile.Type;

export const SaveText = Schema.Struct({ ...onHost, ...EditedText.fields });

/** Where a plugin's requests end that send files to hosts, and that ask for them. */
export const UPLOADS = "uploads";
export const FILE = "file";
