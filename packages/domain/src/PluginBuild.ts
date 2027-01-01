import * as Schema from "effect/Schema";

import { SharedCredentialRef } from "./Credential.ts";
import { NOTICES_FILE } from "./Licenses.ts";
import { PluginId } from "./Plugin.ts";
import { PluginSigner } from "./PluginSigner.ts";
import { ReleaseInfo } from "./Update.ts";

/** `1.4.0`, and `2.0.0-beta.1` for one that is not out yet. */
export const PluginVersion = Schema.String.check(Schema.isPattern(/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/));

/** A repository at GitHub, as `mira/loft-tides`. */
const RepositoryName = Schema.String.check(Schema.isPattern(/^[\w.-]+\/[\w.-]+$/));

/** A file of a half in the app. Its name has a hash of what is in it, as those of the app itself. */
const PluginPart = Schema.String.check(Schema.isPattern(/^[\w.-]+-[\w-]{8}\.[a-z0-9]+$/));

export const isPluginPart = Schema.is(PluginPart);

/** What a plugin that was built apart says of itself. Loft reads it before it runs anything of the plugin. */
export const PluginManifest = Schema.Struct({
  id: PluginId,
  name: Schema.NonEmptyString,
  description: Schema.String,
  version: PluginVersion,
  /** The `CONTRACT_VERSION` of the Loft that it was built for. */
  contract: Schema.Int,
  /** Plugins without which it does not run. */
  needs: Schema.Array(PluginId),
  /**
   * Its half in the app, by the kind of app that the files are for. `web` is for a page with an import map: those that it
   * cannot do without, the one to begin with first. Other kinds would stand beside it.
   */
  app: Schema.optionalKey(Schema.Struct({ web: Schema.optionalKey(Schema.Array(PluginPart)) })),
  /** Where its releases are, which is asked only of one that comes along with Loft: else who adds it says so. */
  releases: Schema.optionalKey(RepositoryName),
  /** Of this version. The repository may supply it when the file is found. */
  release: Schema.optionalKey(ReleaseInfo),
});
export type PluginManifest = typeof PluginManifest.Type;

/** What is in the file of a plugin, a ZIP. */
export const FILES = {
  manifest: "plugin.json",
  server: "server.mjs",
  /** What the half in the app may have as classes of Tailwind: a list in JSON. */
  classes: "classes.json",
  changes: "CHANGELOG.md",
  /** The terms of what others wrote that is built in, if anything is. */
  notices: NOTICES_FILE,
} as const;

/** The folder in it with its half for a page, if it has one: modules that find each other by their names. */
export const WEB_FOLDER = "app/web/";

/** What the app that is built has for the styles of plugins, in a file beside it. */
export const STYLES_FILE = "plugin-styles.json";
export const PluginStyles = Schema.fromJsonString(
  Schema.Struct({
    /** The definitions that the classes of the app are made by. */
    css: Schema.String,
    /** Those that the app has itself. */
    classes: Schema.Array(Schema.String),
  }),
);

/** The first number of a version. Another one says that something is not as it was. */
export const majorOf = (version: string): number => Number(version.split(".", 1)[0]);

const REPOSITORY = /^(?:https:\/\/github\.com\/)?([\w.-]+\/[\w.-]+?)(?:\.git)?(?:\/releases(?:\/.*)?)?\/?$/;

/** Where a plugin is from. Newer versions are looked for there. */
export const PluginSource = Schema.Union([
  /** Somebody had it. */
  Schema.TaggedStruct("File", {}),
  /** Always the newest one is there. */
  Schema.TaggedStruct("Address", { url: Schema.String.check(Schema.isPattern(/^https?:\/\/[^\s]+$/)) }),
  /** At GitHub: the file is of its newest release that has one. */
  Schema.TaggedStruct("Repository", {
    repository: RepositoryName,
    /** Of an account at GitHub, for one that not everybody sees. */
    credential: Schema.NullOr(SharedCredentialRef),
  }),
]);
export type PluginSource = typeof PluginSource.Type;

/** What somebody wrote: a repository as `mira/loft-tides` or by its page, or an address; nothing if it is neither. */
export const readPluginSource = (text: string): PluginSource | undefined => {
  const said = text.trim();
  const repository = REPOSITORY.exec(said)?.[1];
  if (repository !== undefined) {
    return { _tag: "Repository", repository, credential: null };
  }
  const url = URL.parse(said);
  return url !== null && /^https?:$/.test(url.protocol) ? { _tag: "Address", url: said } : undefined;
};

/** For people: `mira/loft-tides`, or `example.com`; nothing for a file. */
export const writePluginSource = (source: PluginSource): string | null => {
  switch (source._tag) {
    case "File":
      return null;
    case "Address":
      return new URL(source.url).host;
    case "Repository":
      return source.repository;
  }
};

/** A build that is there to be taken. Nothing of it has run. */
export const FoundPlugin = Schema.Struct({
  hash: Schema.String,
  manifest: PluginManifest,
  source: PluginSource,
  /** What is new, in Markdown: that of the release, or what the file brings along. */
  changes: Schema.NullOr(Schema.String),
  /** The page of the release. */
  page: Schema.NullOr(Schema.String),
  /** None if it is not signed. */
  signer: Schema.NullOr(PluginSigner),
});
export type FoundPlugin = typeof FoundPlugin.Type;
