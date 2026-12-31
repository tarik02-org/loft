import { FileAddress } from "@loft/domain/FilePlace";
import { MAX_FILE_SIZE } from "@loft/domain/WorkspaceFile";
import { makeItemKind } from "@loft/plugin/ItemKind";
import * as Schema from "effect/Schema";

import { CraftId } from "./contract/CraftId.ts";
import { PLUGIN } from "./topics.ts";

/** Of a page with all that is put into it, in bytes: as much as one file of a project may have. */
export const MOST = MAX_FILE_SIZE;

/** Whether a file can be shown as a page, by its name. */
export const isPage = (path: string): boolean => /\.html?$/i.test(path);

/** One time that an agent has shown a craft, unless it was the same as before. The first is 1. */
const Version = Schema.Struct({
  number: Schema.Int,
  /** In milliseconds since the epoch. */
  shownAt: Schema.Finite,
});
type Version = typeof Version.Type;

/** A page of HTML that an agent has made and shown. It is known by its file. */
export const Craft = Schema.Struct({
  id: CraftId,
  file: FileAddress,
  title: Schema.String,
  /** Also of the last time that brought no other version. */
  shownAt: Schema.Finite,
  /** The oldest first; there is always one. */
  versions: Schema.Array(Version),
});
export type Craft = typeof Craft.Type;

/** What there is to see of a file now. */
export const Sight = Schema.Struct({
  /** Nothing if there never was any. */
  page: Schema.NullOr(Schema.String),
  /** The version that this is; nothing for what no agent has shown yet. */
  version: Schema.NullOr(Schema.Int),
  /** Why the file cannot be read. The page is its last version then. */
  problem: Schema.NullOr(Schema.String),
});
export type Sight = typeof Sight.Type;

/** Stands in a thread where its agent has shown a craft. */
export const SHOWN = makeItemKind({
  plugin: PLUGIN,
  name: "shown",
  version: 1,
  data: Schema.Struct({ file: FileAddress, title: Schema.String, version: Schema.Int }),
  text: ({ title }) => title,
});
