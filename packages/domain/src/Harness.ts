import * as Schema from "effect/Schema";

import { SharedCredentialRef } from "./Credential.ts";
import { EnvironmentId } from "./EnvironmentId.ts";
import { Effort } from "./Model.ts";
import { GivenProviderName, ProviderName } from "./Provider.ts";
import { ReleaseAddress } from "./ReleasePlace.ts";

/** Which program it is, by the plugin that knows it: `claude-code`. */
export const HarnessKindId = Schema.NonEmptyString.pipe(Schema.brand("HarnessKindId"));
export type HarnessKindId = typeof HarnessKindId.Type;

/** A program that people sign in to with their own account. */
export const HarnessKind = Schema.Struct({
  id: HarnessKindId,
  /** As its maker calls it: `Claude Code`. */
  name: Schema.String,
  /** The version that Loft brings to a host. */
  version: Schema.String,
  /** Where its maker says how it is installed. */
  home: Schema.String,
  /** Whose mark it has. */
  mark: Schema.String,
});
export type HarnessKind = typeof HarnessKind.Type;

/** What the program said of itself. */
export const HarnessState = Schema.Union([
  Schema.TaggedStruct("Ready", {
    version: Schema.String,
    /** What the person is signed in with, in the maker's words: `Claude Max`. */
    plan: Schema.NullOr(Schema.String),
    /** When the sign-in ends, in milliseconds since the epoch. */
    until: Schema.NullOr(Schema.Finite),
  }),
  Schema.TaggedStruct("SignedOut", { version: Schema.String }),
  /** Older than what Loft can work with. */
  Schema.TaggedStruct("TooOld", { version: Schema.String, least: Schema.String }),
  /** There is no program at the path that somebody gave. */
  Schema.TaggedStruct("Missing", {}),
  /** Loft brings it there now: how much of it has come, from 0 to 1. */
  Schema.TaggedStruct("Getting", { part: Schema.Finite }),
  /** It could not be brought, or does not run there. */
  Schema.TaggedStruct("Failed", { detail: Schema.String }),
  /** Nobody could ask it. */
  Schema.TaggedStruct("Away", { detail: Schema.String }),
]);
export type HarnessState = typeof HarnessState.Type;

/** A model as the program names it. What else is known of it is from catalogs, by who made it. */
export const HarnessModel = Schema.Struct({
  id: Schema.NonEmptyString,
  name: Schema.String,
  /** `anthropic/claude-opus-5-6`, where the program says which one it is. */
  made: Schema.optionalKey(Schema.String),
  /** None if it says nothing of them. */
  efforts: Schema.NullOr(Schema.Array(Effort)),
  fast: Schema.optionalKey(Schema.Boolean),
});
export type HarnessModel = typeof HarnessModel.Type;

const Folder = Schema.String.check(
  Schema.isPattern(/^(?:~|~\/[^\0\n]*|\/[^\0\n]*)$/, { description: "a full path, or one from `~/`" }),
);

/** Where Loft gets the program instead: from the releases of a repository, and so is each newer one. */
export const HarnessRepository = Schema.Struct({
  address: ReleaseAddress,
  /** What the file is called there, with `{version}` where its version is. */
  file: Schema.NonEmptyString,
  /** For one that not everybody sees. Its token never gets to the host. */
  credential: Schema.NullOr(SharedCredentialRef),
});
export type HarnessRepository = typeof HarnessRepository.Type;

/** A file of a release that may be the program: as it is called there, and in each release. */
export const HarnessFile = Schema.Struct({ name: Schema.String, file: Schema.String });
export type HarnessFile = typeof HarnessFile.Type;

/** What the newest release of a repository has for a host. */
export const HarnessFiles = Schema.Struct({
  /** What the release calls itself. */
  release: Schema.String,
  /** The system of the host, for people: `Linux x64`. `null` if nobody could ask it. */
  system: Schema.NullOr(Schema.String),
  files: Schema.Array(HarnessFile),
  /** The `file` that is for this host, if one is by its name. */
  fitting: Schema.NullOr(Schema.String),
});
export type HarnessFiles = typeof HarnessFiles.Type;

/**
 * A program of its maker in an environment, its host, where somebody has signed in to it. Its models are offered as those
 * of a provider, and its name is one of theirs. Agents on them work wherever their threads do, and not there.
 */
export const Harness = Schema.Struct({
  name: GivenProviderName,
  kind: HarnessKindId,
  /** `null` once that environment is gone. */
  environmentId: Schema.NullOr(EnvironmentId),
  /** Its home there: its sign-in is in it, and what it remembers. Loft reads neither. */
  folder: Schema.String,
  /** Where the program is that the person looks after; `null` for the one that Loft brings and keeps up to date. */
  program: Schema.NullOr(Schema.String),
  /** Where that is from which Loft brings, if not from its maker. */
  repository: Schema.NullOr(HarnessRepository),
  /** `null` until it was asked. */
  state: Schema.NullOr(HarnessState),
  models: Schema.Array(HarnessModel),
  /** What a person types there to sign in; `null` while the plugin that knows it does not run. */
  signIn: Schema.NullOr(Schema.String),
});
export type Harness = typeof Harness.Type;

export const SaveHarness = Schema.Struct({
  name: ProviderName,
  kind: HarnessKindId,
  environmentId: EnvironmentId,
  /** Without one it gets a new one. */
  folder: Schema.NullOr(Folder),
  program: Schema.NullOr(Folder),
  repository: Schema.NullOr(HarnessRepository),
});
export type SaveHarness = typeof SaveHarness.Type;
