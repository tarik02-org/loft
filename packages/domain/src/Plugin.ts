import * as Schema from "effect/Schema";

import { PluginAction } from "./Access.ts";
import { Category } from "./Category.ts";
import { PLUGIN_ID } from "./limits.ts";
import { PluginSigner } from "./PluginSigner.ts";
import { ReleaseInfo } from "./Update.ts";

export const PluginId = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}$`))).pipe(
  Schema.brand("PluginId"),
);
export type PluginId = typeof PluginId.Type;

/** A kind of items in threads, by its plugin: `coding/notice`. */
export const PluginItemKind = Schema.String.check(Schema.isPattern(new RegExp(`^${PLUGIN_ID}/${PLUGIN_ID}$`))).pipe(
  Schema.brand("PluginItemKind"),
);
export type PluginItemKind = typeof PluginItemKind.Type;

export const PluginState = Schema.Union([
  Schema.TaggedStruct("Running", {}),
  /** A person turned it off. */
  Schema.TaggedStruct("Off", {}),
  /** It needs another one, which does not run. */
  Schema.TaggedStruct("Waiting", { on: PluginId }),
  /** It could not start. */
  Schema.TaggedStruct("Broken", { detail: Schema.String }),
]);
export type PluginState = typeof PluginState.Type;

/** Something of a plugin that does not go on, though the plugin runs. */
export const PluginProblem = Schema.Struct({ about: Schema.String, detail: Schema.String });
export type PluginProblem = typeof PluginProblem.Type;

/** The program that a plugin works with and gets by itself, while it is not there. */
export const PluginSetup = Schema.Union([
  /** How much of it is there, from 0 to 1. */
  Schema.TaggedStruct("Getting", { part: Schema.Finite }),
  Schema.TaggedStruct("Failed", { detail: Schema.String }),
]);
export type PluginSetup = typeof PluginSetup.Type;

export const PluginInfo = Schema.Struct({
  id: PluginId,
  name: Schema.String,
  description: Schema.String,
  /** What stays outside of Loft when its data is deleted. */
  leaves: Schema.NullOr(Schema.String),
  needs: Schema.Array(PluginId),
  state: PluginState,
  /** Of one that did not come with Loft. */
  version: Schema.optionalKey(Schema.String),
  /** Of the same; none if nobody has signed it. */
  signer: Schema.optionalKey(Schema.NullOr(PluginSigner)),
  /** The name of the one that came with Loft and is back once this one is removed. */
  inPlaceOf: Schema.optionalKey(Schema.String),
  /** Whether it stays there also when a newer one comes with Loft. */
  isKept: Schema.optionalKey(Schema.Boolean),
  /** Its file came with this Loft, and nobody has added it: turning it on does that. */
  comesAlong: Schema.optionalKey(Schema.Literal(true)),
  /** Where the app gets its half from, if it has one and did not come with Loft. */
  app: Schema.optionalKey(Schema.String),
  /** A newer version that did not start, so the one before runs again. */
  failed: Schema.optionalKey(Schema.Struct({ version: Schema.String, detail: Schema.String, build: Schema.String })),
  /** Where it is from, for people; nothing if somebody had the file. */
  from: Schema.optionalKey(Schema.String),
  /** Whether newer versions are taken without asking. */
  updatesItself: Schema.optionalKey(Schema.Boolean),
  /** A newer version that there is. */
  newer: Schema.optionalKey(
    Schema.Struct({
      build: Schema.String,
      version: Schema.String,
      changes: Schema.NullOr(Schema.String),
      release: Schema.optionalKey(ReleaseInfo),
      page: Schema.NullOr(Schema.String),
      signer: Schema.NullOr(PluginSigner),
    }),
  ),
  /** Of one that runs. */
  setup: Schema.optionalKey(PluginSetup),
  problems: Schema.Array(PluginProblem),
  /** While it is being turned off: what it is still asked to do, which it waits for. */
  stopsAfter: Schema.optionalKey(Schema.Array(Schema.String)),
  /**
   * Whether agents can get tools or instructions from it. Equipment still needs to be available separately.
   */
  isByPlace: Schema.Boolean,
  /** The tools that agents have by it. Only while it runs, as all below. */
  tools: Schema.Array(
    Schema.Struct({
      set: Schema.String,
      tools: Schema.Array(
        Schema.Struct({
          name: Schema.String,
          category: Category,
          /** Whether it is decided about each of the plugin's equipment by itself, and so about groups of it. */
          isForInstances: Schema.optionalKey(Schema.Literal(true)),
        }),
      ),
    }),
  ),
  /** Set if it can decide before the person is asked: what it is called where one chooses who does. */
  approver: Schema.optionalKey(Schema.String),
  /** What its agents may need leave for, besides calling its tools. */
  actions: Schema.Array(PluginAction),
});
export type PluginInfo = typeof PluginInfo.Type;

/** What a plugin has kept, for who is about to delete it. */
export const PluginData = Schema.Struct({
  /** Of its own, and how many bytes they take. */
  tables: Schema.Int,
  size: Schema.Finite,
  /** What it put into threads, and into how many. */
  items: Schema.Int,
  threads: Schema.Int,
  /** Threads whose agents it runs and remembers what for. They go on with what is shown, and nothing else. */
  agents: Schema.Int,
  /** What a person chose in it. */
  choices: Schema.Int,
  /** Names of environments that it made and that are not deleted. Its data stays while there are any. */
  environments: Schema.Array(Schema.String),
});
export type PluginData = typeof PluginData.Type;
