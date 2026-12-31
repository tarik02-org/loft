import * as Schema from "effect/Schema";

import { SharedCredentialRef } from "./Credential.ts";
import { EnvironmentId } from "./Environment.ts";
import { ThreadId } from "./Thread.ts";

export const StorageId = Schema.String.pipe(Schema.brand("StorageId"));
export type StorageId = typeof StorageId.Type;

/** A kind of storage that a plugin brings: the ID of the plugin, or one that begins with it. */
export const StorageKindId = Schema.NonEmptyString.pipe(Schema.brand("StorageKindId"));
export type StorageKindId = typeof StorageKindId.Type;
/** The plugin that it is of, also of one that is not there. */
export const pluginOfKind = (kind: StorageKindId): string => kind.split(":", 1).join();

/** What the plugin needs to know of one of them, which only it can read. No secret is among it. */
export const StorageSettings = Schema.Record(Schema.String, Schema.Json);
export type StorageSettings = typeof StorageSettings.Type;

/** One that a plugin opens. */
export const PluginPlace = Schema.TaggedStruct("Plugin", {
  kind: StorageKindId,
  settings: StorageSettings,
  /** What signs in there, if anything has to. */
  credential: Schema.NullOr(SharedCredentialRef),
});
export type PluginPlace = typeof PluginPlace.Type;

export const StoragePlace = Schema.Union([
  /** A folder of the data directory. */
  Schema.TaggedStruct("Folder", {}),
  PluginPlace,
]);
export type StoragePlace = typeof StoragePlace.Type;

/** Something that could not be moved, by what a person knows it by. */
export const Unmoved = Schema.Union([
  Schema.TaggedStruct("File", {
    name: Schema.String,
    /** A conversation that has it; none if it was never sent. */
    thread: Schema.NullOr(Schema.Struct({ id: ThreadId, title: Schema.String })),
  }),
  Schema.TaggedStruct("Archive", { environmentId: EnvironmentId, name: Schema.String }),
]);
export type Unmoved = typeof Unmoved.Type;

const Moving = Schema.Struct({
  to: StorageId,
  /** How much of it is there, from 0 to 1. */
  done: Schema.Finite,
  /** Why it does not go on. */
  problem: Schema.NullOr(Schema.String),
  unmoved: Schema.Array(Unmoved),
});
type Moving = typeof Moving.Type;

/**
 * Where the server keeps files of conversations and archives of environments. They are encrypted before they get there.
 * The folder of the server is always one.
 */
export const Storage = Schema.Struct({
  id: StorageId,
  name: Schema.String,
  place: StoragePlace,
  /** Whether the plugin that opens it does not run: then nothing can be read there, nor stored. */
  isAway: Schema.Boolean,
  /** Whether new files go there, as they do to one. */
  takesNew: Schema.Boolean,
  /** Of files and archives; equal files are one. Copies of what is elsewhere do not count. */
  count: Schema.Finite,
  size: Schema.Finite,
  /** All that is in it goes to another one. */
  moving: Schema.NullOr(Moving),
});
export type Storage = typeof Storage.Type;
