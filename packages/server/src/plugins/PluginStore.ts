import type { Stored } from "@loft/database/Store";
import { PluginId } from "@loft/domain/Plugin";
import { FoundPlugin, PluginManifest, PluginSource } from "@loft/domain/PluginBuild";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

/** A public key, `OF_LOFT`, or none. */
const SignedBy = Schema.NullOr(Schema.String);

/** A version of a plugin that somebody added. */
export const PluginBuild = Schema.Struct({
  hash: Schema.String,
  manifest: PluginManifest,
  /** Why it did not start. */
  problem: Schema.NullOr(Schema.String),
  signedBy: SignedBy,
});
export type PluginBuild = typeof PluginBuild.Type;

/** The same as far as a newer one is compared with it. */
export const KnownBuild = Schema.Struct({
  hash: Schema.String,
  version: Schema.String,
  contract: Schema.Int,
  file: Schema.Uint8Array,
  signedBy: SignedBy,
});
export type KnownBuild = typeof KnownBuild.Type;

/** Where a plugin is from. */
export const Followed = Schema.Struct({
  id: PluginId,
  source: PluginSource,
  updatesItself: Schema.Boolean,
  /** Whether it stays in the place of Loft's own also when that is newer. */
  isKept: Schema.Boolean,
});
export type Followed = typeof Followed.Type;

/** A build that is there to be taken. */
export const FoundBuild = Schema.Struct({ ...Struct.omit(FoundPlugin.fields, ["signer"]), signedBy: SignedBy });
export type FoundBuild = typeof FoundBuild.Type;

/** The same with its file. */
export const FoundFile = Schema.Struct({
  file: Schema.Uint8Array,
  manifest: PluginManifest,
  source: PluginSource,
  signedBy: SignedBy,
});
export type FoundFile = typeof FoundFile.Type;

/** The tables `plugin_builds`, `plugin_sources`, `found_plugins`, `plugin_publishers` and `plugins_turned`. */
export class PluginStore extends Context.Service<
  PluginStore,
  {
    /** By their plugins, of each the last first. Those that another version of Loft wrote in its own way are left out. */
    readonly builds: Stored<ReadonlyArray<PluginBuild>>;
    /** Those of one plugin, the last first. */
    readonly buildsOf: (id: PluginId) => Stored<ReadonlyArray<KnownBuild>>;
    readonly fileOf: (hash: string) => Stored<Uint8Array | undefined>;
    /**
     * From then on it is the last of its plugin, and nothing is wrong with it. Of those before it the last that started
     * stays, as a way back.
     */
    readonly putBuild: (
      hash: string,
      manifest: PluginManifest,
      file: Uint8Array,
      signedBy: string | null,
    ) => Stored<void>;
    /** Has one that is there be the last again, with nothing wrong with it. Answers whose it is. */
    readonly againBuild: (hash: string) => Stored<PluginId | undefined>;
    readonly noteProblem: (hash: string, detail: string) => Stored<void>;
    /** Answers whether there were any. */
    readonly removeBuilds: (id: PluginId) => Stored<boolean>;

    /** What there is to be taken, the first that was found first. */
    readonly found: Stored<ReadonlyArray<FoundBuild>>;
    readonly foundFile: (hash: string) => Stored<FoundFile | undefined>;
    readonly keepFound: (one: FoundBuild, file: Uint8Array) => Stored<void>;
    readonly forgetFound: (hash: string) => Stored<void>;
    /** Forgets what was found of a plugin, but for one. */
    readonly forgetFoundOf: (id: PluginId, but?: string) => Stored<void>;
    /** Forgets what somebody has looked at more than a day ago and did not take, of plugins that are not there. */
    readonly forgetOld: Stored<void>;
    /** All versions of a plugin that are there or were found. */
    readonly versionsOf: (id: PluginId) => Stored<ReadonlyArray<string>>;

    readonly followed: Stored<ReadonlyArray<Followed>>;
    /** Says where one is from. Whether it updates itself and is kept stays as it was. */
    readonly follow: (id: PluginId, source: PluginSource) => Stored<void>;
    /** Answers whether it is known where it is from. */
    readonly updateItself: (id: PluginId, isOn: boolean) => Stored<boolean>;
    /** The same. */
    readonly keep: (id: PluginId, isKept: boolean) => Stored<boolean>;
    readonly unfollow: (id: PluginId) => Stored<void>;
    /**
     * Those for which nobody has looked for six hours, and each that has no build for this contract. They count as looked
     * for from now on.
     */
    readonly due: (contract: number) => Stored<ReadonlyArray<Followed>>;

    /** What people call those whose keys they trust, by the key. */
    readonly publishers: Stored<ReadonlyMap<string, string>>;
    readonly trust: (key: string, name: string) => Stored<void>;
    readonly distrust: (key: string) => Stored<void>;
    /** Forgets those of whom there is no plugin. */
    readonly forgetPublishers: Stored<void>;

    /** What people have turned on or off, by plugin. */
    readonly turned: Stored<ReadonlyMap<string, boolean>>;
    readonly turn: (id: PluginId, isOn: boolean) => Stored<void>;
    readonly forgetTurned: (id: PluginId) => Stored<void>;
  }
>()("@loft/server/plugins/PluginStore") {}
