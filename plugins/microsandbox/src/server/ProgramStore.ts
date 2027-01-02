import type { Stored } from "@loft/database/Store";
import { SaidRoom } from "@loft/domain/Room";
import { MachineSize } from "@loft/domain/Template";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import * as Struct from "effect/Struct";

import { Allowed } from "../Server.ts";

/** A server whose program was let in, as it said of itself the last time. */
export const StoredProgram = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  version: Schema.String,
  problem: Schema.NullOr(Schema.String),
  /** When it called or was there last, in milliseconds since the epoch. */
  seenAt: Schema.Finite,
  /** The most that a person lets one sandbox there have. */
  mostCpus: Schema.NullOr(MachineSize.fields.cpus),
  mostMemoryMb: Schema.NullOr(MachineSize.fields.memoryMb),
  mostDiskGb: Schema.NullOr(MachineSize.fields.diskGb),
  /** The same for all of them together. */
  togetherAwake: Schema.NullOr(Schema.Int),
  togetherCpus: Allowed.fields.cpus,
  togetherMemoryMb: Allowed.fields.memoryMb,
  togetherDiskGb: Allowed.fields.diskGb,
  /** How much the server itself has, once it was asked. */
  memoryMb: Schema.NullOr(Schema.Int),
  /** Whether sandboxes are archived there before the disk is full, and with how much room that begins and ends. */
  keepsRoom: Schema.Boolean,
  roomBelowGb: SaidRoom.fields.belowGb,
  roomUntilGb: SaidRoom.fields.untilGb,
});
export type StoredProgram = typeof StoredProgram.Type;
const Most = StoredProgram.mapFields(
  Struct.pick([
    "mostCpus",
    "mostMemoryMb",
    "mostDiskGb",
    "togetherAwake",
    "togetherCpus",
    "togetherMemoryMb",
    "togetherDiskGb",
    "keepsRoom",
    "roomBelowGb",
    "roomUntilGb",
  ]),
);
export type Most = typeof Most.Type;
const Said = StoredProgram.mapFields(Struct.pick(["name", "version", "problem"]));
export type Said = typeof Said.Type;

/** The programs that are let in, each by its key, in Base64. */
export class ProgramStore extends Context.Service<
  ProgramStore,
  {
    /** The first one that was let in goes first. */
    readonly all: Stored<ReadonlyArray<StoredProgram>>;
    /** It has called, and says this of itself; nothing if none has the key. */
    readonly called: (key: string, said: Said) => Stored<StoredProgram | undefined>;
    readonly add: (key: string, said: Said) => Stored<StoredProgram>;
    /**
     * Has it be known by another key, and by this one no more. Says whether one is known by that other key now, also if this
     * was done before.
     */
    readonly renew: (former: string, next: string) => Stored<boolean>;
    /** Nothing if there is none any more. */
    readonly limit: (id: string, most: Most) => Stored<StoredProgram | undefined>;
    readonly measured: (id: string, memoryMb: number) => Stored<void>;
    /** It was there until now. */
    readonly left: (id: string) => Stored<void>;
    readonly has: (id: string) => Stored<boolean>;
    readonly remove: (id: string) => Stored<void>;
  }
>()("@loft/plugin-microsandbox/server/ProgramStore") {}
