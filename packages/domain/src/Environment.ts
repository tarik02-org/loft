import { taggedReason } from "@loft/utils/Reason";
import * as Schema from "effect/Schema";

import { CommandShell, ShellChoice } from "./CommandShell.ts";
import { SharedCredentialRef } from "./Credential.ts";
import { EnvironmentId } from "./EnvironmentId.ts";
import { CopyRule } from "./FileSettings.ts";
import { nameIn, slugOf } from "./limits.ts";
import { PluginId } from "./Plugin.ts";
import { TemplateId } from "./Template.ts";
import { Zones } from "./Zones.ts";

export { EnvironmentId };

export const ENVIRONMENT_NAME = slugOf(41);
/** A name for it, of what something calls itself. */
export const environmentNameFrom = (said: string): string =>
  said
    .toLowerCase()
    // As in “Kim's MacBook”.
    .replaceAll(/['’]/g, "")
    .replaceAll(/[^a-z0-9]+/g, "-")
    .replaceAll(/^-+|-+$/g, "")
    // With room for a number after it.
    .slice(0, 37) || "computer";

/** The name agents address an environment by: `bash(at: "nimbus")`. */
export const EnvironmentName = nameIn(ENVIRONMENT_NAME);

/** The key of a host, as a file of known hosts has it, without the name. */
const HostKeyLine = Schema.String.check(Schema.isPattern(/^[a-z0-9@.-]+ [A-Za-z0-9+/]+=*$/));
/** A host on the way to another one. */
export const SshHop = Schema.Struct({
  /** What people call it. */
  name: Schema.String,
  host: Schema.NonEmptyString,
  user: Schema.NonEmptyString,
  port: Schema.Int,
  /** The stored key that it is signed in to with. Without one, nobody but a person gets there. */
  credential: Schema.optionalKey(SharedCredentialRef),
  /** The one that a person has trusted. */
  hostKey: Schema.optionalKey(HostKeyLine),
});
export type SshHop = typeof SshHop.Type;

export const SshTarget = Schema.TaggedStruct("Ssh", {
  /** A host name, or an alias of the server's `~/.ssh/config`. */
  host: Schema.NonEmptyString,
  user: Schema.optionalKey(Schema.NonEmptyString),
  port: Schema.optionalKey(Schema.Int),
  identityFile: Schema.optionalKey(Schema.NonEmptyString),
  /** A stored SSH key to sign in with, instead of a file. */
  credential: Schema.optionalKey(SharedCredentialRef),
  /** The hosts that it is reached through, the first one first. */
  via: Schema.optionalKey(Schema.Array(SshHop)),
  /**
   * What a plugin has that this is, such as a host of the plugin `ssh`, by its row there. All that is said here of how it
   * is reached is what the plugin says of that, and changes with it: `docs/internals/environments.md`.
   */
  follows: Schema.optionalKey(Schema.Struct({ page: PluginId, row: Schema.String })),
  /** Its key, where the plugin says it. That of any other is kept as the person trusts it. */
  hostKey: Schema.optionalKey(HostKeyLine),
});
export type SshTarget = typeof SshTarget.Type;

/** The machine the server itself runs on. */
export const LocalTarget = Schema.TaggedStruct("Local", {});

/** Loft made it from a template, which may be gone since. It sleeps, wakes and ends: see `Machine`. */
export const MadeTarget = Schema.TaggedStruct("Made", {
  templateId: TemplateId,
  /** A person gave it this name, rather than Loft's `<template>-<hex>`. */
  isNamed: Schema.optionalKey(Schema.Literal(true)),
});
export type MadeTarget = typeof MadeTarget.Type;

/** Somebody's own computer, which calls Loft: see `Computer`. */
export const ComputerTarget = Schema.TaggedStruct("Computer", {});

/** How an environment is reached: a member here is a case in the server's `EnvironmentConnections`. */
export const Target = Schema.Union([SshTarget, LocalTarget, MadeTarget, ComputerTarget]);
export type Target = typeof Target.Type;

const EnvironmentFolder = Schema.String.check(
  Schema.isPattern(/^(?:~|~\/[^\0\n]*|\/[^\0\n]*|[A-Za-z]:[\\/][^\0\n]*)$/, {
    description: "a full path, or one from `~/`",
  }),
);

export const Environment = Schema.Struct({
  id: EnvironmentId,
  name: EnvironmentName,
  target: Target,
  /** The zones whose threads may use it. */
  zones: Zones,
  /** Of files that agents show from there; by size without it. One from a template goes by that. */
  copies: Schema.optionalKey(CopyRule),
  /** Where commands begin for a project that has said no folder; the home folder without it. */
  folder: Schema.optionalKey(EnvironmentFolder),
  /** The one that terminals of people begin with; that of the user there without it. Agents go on with Bash. */
  shell: Schema.optionalKey(ShellChoice),
  /** Those that were there when Loft looked last. */
  shells: Schema.optionalKey(Schema.Array(CommandShell)),
  /**
   * Nothing may reach it: a person has turned it off, or it is the server's own machine and whoever deploys Loft does not
   * let anything run there.
   */
  isTurnedOff: Schema.optionalKey(Schema.Literal(true)),
});
export type Environment = typeof Environment.Type;

export const SaveEnvironment = Schema.Struct({
  name: EnvironmentName,
  target: Target,
  zones: Zones,
  copies: Schema.optionalKey(CopyRule),
  folder: Schema.optionalKey(EnvironmentFolder),
  shell: Schema.optionalKey(ShellChoice),
});
export type SaveEnvironment = typeof SaveEnvironment.Type;

/** Somebody who is in one by `loft ssh`, for as long as that lasts. It keeps one that Loft made awake. */
export const Visit = Schema.Struct({
  environmentId: EnvironmentId,
  /** The name of the access, as Settings → Sign-in has it. */
  access: Schema.String,
});
export type Visit = typeof Visit.Type;

/** What an SSH host presents, to compare with a fingerprint obtained another way before trusting it. */
export const HostKey = Schema.Struct({ lines: Schema.Array(Schema.String), fingerprints: Schema.Array(Schema.String) });
export type HostKey = typeof HostKey.Type;

export const Status = Schema.Struct({ os: Schema.String, arch: Schema.String, home: Schema.String });
export type Status = typeof Status.Type;

export class EnvironmentUnavailable extends Schema.TaggedError<EnvironmentUnavailable>()("EnvironmentUnavailable", {
  environment: Schema.String,
  /**
   * Of one that Loft made: `Asleep` until something is to run there, as looking at it does not wake it; `Waking`
   * is on its way; and `Gone` does not come back. Somebody's own computer is `Away` until it calls again.
   * One over SSH is `TurnedOff` while a person has it so, and the server's own machine where whoever deploys Loft has not
   * allowed it.
   */
  reason: Schema.Union([
    taggedReason("UnknownHostKey"),
    taggedReason("ChangedHostKey"),
    taggedReason("Unreachable"),
    taggedReason("Away"),
    taggedReason("Asleep"),
    taggedReason("Waking"),
    taggedReason("Gone"),
    taggedReason("TurnedOff"),
  ]),
  detail: Schema.String,
}) {
  /** Local diagnostics only, never part of the schema. */
  declare readonly cause?: unknown;

  override get message(): string {
    return `Environment ${this.environment} is unavailable: ${this.detail}`;
  }
}

const isUnavailable = Schema.is(EnvironmentUnavailable);
/** The name of the one that something did not reach because nobody has trusted its host key. */
export const untrustedIn = (error: unknown): string | undefined =>
  isUnavailable(error) && error.reason._tag === "UnknownHostKey" ? error.environment : undefined;
