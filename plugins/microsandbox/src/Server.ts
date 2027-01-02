import { PluginId } from "@loft/domain/Plugin";
import { SaidRoom } from "@loft/domain/Room";
import { MostSize, ProviderId } from "@loft/domain/Template";
import type { Variables } from "@loft/domain/ownTls";
import { wholeIn } from "@loft/domain/limits";
import * as Schema from "effect/Schema";

export const PLUGIN = PluginId.make("microsandbox");

/**
 * - `Here`: its program has called, and answers.
 * - `Away`: it has not called since a while. Its environments are back when it is.
 * - `Unfit`: its program is not of a version that this Loft understands. Its environments are away until the command was run
 *   there again.
 */
export const ServerState = Schema.Literals(["Here", "Away", "Unfit"]);
export type ServerState = typeof ServerState.Type;

/** How many sandboxes may be awake on a server. */
export const AWAKE = { min: 1, max: 1000 } as const;

/** What all sandboxes of a server may have together. `null` is what the program goes by itself then. */
export const Together = Schema.Struct({
  /** Of those that are awake, as is the memory. */
  cpus: Schema.NullOr(Schema.Int),
  memoryMb: Schema.NullOr(Schema.Int),
  diskGb: Schema.NullOr(Schema.Int),
}).annotate({ identifier: "Together" });
export type Together = typeof Together.Type;

/** What a person lets all sandboxes of a server have together. */
export const Allowed = Schema.Struct({
  /** How many may be awake. Loft alone goes by it. */
  awake: Schema.NullOr(wholeIn(AWAKE)),
  ...Together.fields,
});
export type Allowed = typeof Allowed.Type;

/** A server that Loft makes environments on. */
export const Server = Schema.Struct({
  providerId: ProviderId,
  /** What it calls itself. */
  name: Schema.String,
  state: ServerState,
  /** Of its program, as it said last. */
  version: Schema.String,
  /** Why it cannot run any, though it answers. */
  problem: Schema.NullOr(Schema.String),
  /** What it still gets before it can run any, which is there in a moment. */
  comes: Schema.NullOr(Schema.String),
  /** What a person lets one sandbox there have. */
  most: MostSize,
  /** `linux`, `macos` or `windows`, or `null` where it has not called since Loft started. */
  system: Schema.NullOr(Schema.String),
  /** What a person lets all of them have together, and what it goes by where they have said nothing; `null` while that is not known. */
  together: Schema.NullOr(
    Schema.Struct({
      said: Allowed,
      usual: Together,
      /** Somebody works at it, and its program keeps to these itself. Nobody gets past them, also not past what is usual. */
      isComputer: Schema.Boolean,
    }),
  ),
  /** What a person says of how much of its disk stays free. */
  room: SaidRoom,
});
export type Server = typeof Server.Type;

/** What a person runs on a server to add it. */
export const Invitation = Schema.Struct({
  /** Where the script is, from the address of this Loft on. */
  path: Schema.String,
  /** The same for PowerShell. */
  windowsPath: Schema.String,
  /** Of the key that Loft answers TLS with itself, where it does: `scriptCommand`. */
  pin: Schema.NullOr(Schema.String),
  /** In milliseconds since the epoch. */
  until: Schema.Finite,
});
export type Invitation = typeof Invitation.Type;

/** The address by which a server calls this Loft: that of the page, as in the command. */
export const Origin = Schema.String.check(Schema.isPattern(/^https?:\/\/[\w.:[\]-]+$/));

/** Where a server keeps what takes room, as full paths there. What is not said goes into `all`, and that into its user's home folder. */
export const Folders = Schema.Struct({
  all: Schema.optionalKey(Schema.NonEmptyString),
  /** Disks of those that are awake or stopped. */
  sandboxes: Schema.optionalKey(Schema.NonEmptyString),
  /** Disk and memory of those that sleep. */
  asleep: Schema.optionalKey(Schema.NonEmptyString),
  images: Schema.optionalKey(Schema.NonEmptyString),
});
export type Folders = typeof Folders.Type;

/** As the program reads them: `folders.rs`. */
export const variablesOf = ({ all, sandboxes, asleep, images }: Folders): Variables => ({
  ...(all === undefined ? {} : { LOFT_FOLDER: all }),
  ...(sandboxes === undefined ? {} : { LOFT_SANDBOXES: sandboxes }),
  ...(asleep === undefined ? {} : { LOFT_ASLEEP: asleep }),
  ...(images === undefined ? {} : { LOFT_IMAGES: images }),
});

/** What came of the script in an environment. */
export const AddedServer = Schema.Struct({
  providerId: ProviderId,
  /** The user there, if all of theirs ends once nobody is signed in as them: only an administrator can change that then. */
  endsWith: Schema.NullOr(Schema.String),
});
export type AddedServer = typeof AddedServer.Type;

/** The script did not get to its end in an environment. */
export class ScriptFailed extends Schema.TaggedError<ScriptFailed>()("ScriptFailed", {
  environment: Schema.String,
  /** The last that it printed. */
  printed: Schema.String,
}) {
  override get message(): string {
    return `Couldn't add ${this.environment}`;
  }
}
export const isScriptFailed = Schema.is(ScriptFailed);
