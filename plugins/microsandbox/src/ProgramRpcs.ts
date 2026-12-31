import { Vitals } from "@loft/domain/Vitals";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { Together } from "./Server.ts";

// Loft's side of the protocol with Loft Microsandbox, the program on a server that has the machines. That is in Rust: its types
// are made of this group, by the names that `identifier` and `title` give.

/** Bytes as they are: MessagePack has a form of its own for them. */
const Bytes = Schema.Uint8Array.annotate({ identifier: "Bytes", toCodecJson: () => undefined });

/**
 * So many bytes of a stream may be on their way that nobody has read yet, in each direction. A server that is 40 ms away
 * can send 50 MB in a second by it, and one stream that nobody reads fills no memory and holds up no other.
 */
export const WINDOW = 2 * 1024 * 1024;

/** Loft names a machine, and never uses a name twice. */
export const MachineId = Schema.NonEmptyString.pipe(Schema.brand("MachineId")).annotate({ identifier: "MachineId" });
export type MachineId = typeof MachineId.Type;

/** Loft names what it reads from, so that it can say what to write to. */
export const StreamId = Schema.NonEmptyString.pipe(Schema.brand("StreamId")).annotate({ identifier: "StreamId" });
export type StreamId = typeof StreamId.Type;

/** Of what is said here. With another one, only `hello` and `refuse` are understood, so these two stay as they are. */
export const PROTOCOL = 1;

/** By which key it is to be known from now on. Both keys have signed what was asked, with the next one in it. */
export const NextKey = Schema.Struct({
  key: Schema.Uint8ArrayFromBase64,
  signature: Schema.Uint8ArrayFromBase64,
  /** By the key that Loft knows now. */
  former: Schema.Uint8ArrayFromBase64,
}).annotate({ identifier: "NextKey" });
export type NextKey = typeof NextKey.Type;

/** What is signed, for a program to show who it is. */
const Asked = { server: Schema.String, challenge: Schema.String };

/** Who calls. Loft lets in whose key it knows, or who has the word of the command that a person ran. */
export const Program = Schema.Struct({
  protocol: Schema.Int,
  version: Schema.String,
  /** What the server calls itself. */
  name: Schema.String,
  arch: Schema.String,
  /** `macos` or `windows`; `linux` for one that does not say it. */
  system: Schema.optionalKey(Schema.NullOr(Schema.String)),
  key: Schema.Uint8ArrayFromBase64,
  /** Of what `hello` has asked, with the address that was called. */
  signature: Schema.Uint8ArrayFromBase64,
  invitation: Schema.NullOr(Schema.String),
  /** Whether it has `msb` and libkrunfw already, which it gets from Loft. No machine can run without them. */
  hasRuntime: Schema.Boolean,
  /** Why else no machine can run there, as a person is to read it. */
  problem: Schema.NullOr(Schema.String),
  // An older program says neither. `null` as well, as the types in Rust have it so.
  /** One that Loft was told of and has not said to have. */
  next: Schema.optionalKey(Schema.NullOr(NextKey)),
  /** Whether its key is so old that Loft should ask for the next one. */
  wantsNewKey: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  /** Whether it knows `resize`. */
  resizes: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  /** Whether it knows `update`: its service starts it again. */
  updates: Schema.optionalKey(Schema.NullOr(Schema.Boolean)),
  /** What it goes by until it hears `limits`, on somebody's own computer. Without this it knows nothing of that. */
  usual: Schema.optionalKey(Schema.NullOr(Together)),
  /** Why the one that was to take its place did not come up, until Loft has let it in. */
  notUpdated: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).annotate({ identifier: "Program" });
export type Program = typeof Program.Type;

/** `asleep` with its memory in a file, `stopped` with its disk alone. */
const MachineState = Schema.Literals(["awake", "asleep", "stopped"]).annotate({ identifier: "MachineState" });
type MachineState = typeof MachineState.Type;

const Machine = Schema.Struct({
  id: MachineId,
  state: MachineState,
  /** How much of the disk it takes, in bytes. An older program does not say it. */
  takes: Schema.optionalKey(Schema.NullOr(Schema.Int)),
}).annotate({ identifier: "Machine" });
type Machine = typeof Machine.Type;

/** What a server has of this Loft. */
const Having = Schema.Struct({
  machines: Schema.Array(Machine),
  /** What is wrong there though machines run, as a person is to read it. */
  trouble: Schema.optionalKey(Schema.NullOr(Schema.String)),
}).annotate({ identifier: "Having" });
type Having = typeof Having.Type;

/** For the registry of an image. The program has it in its memory while it gets the image, and nowhere else. */
const RegistryAccess = Schema.Struct({
  user: Schema.String,
  token: Schema.RedactedFromValue(Schema.String.annotate({ identifier: "Secret" })),
}).annotate({ identifier: "RegistryAccess" });
type RegistryAccess = typeof RegistryAccess.Type;

const NewMachine = Schema.Struct({
  id: MachineId,
  image: Schema.String,
  /** Nothing for an image that is for everybody: logins that the server has of its own are never used. */
  access: Schema.NullOr(RegistryAccess),
  cpus: Schema.Int,
  memoryMb: Schema.Int,
  /** Without it as large as disks were before Loft said that. */
  diskMb: Schema.optionalKey(Schema.NullOr(Schema.Int)),
  /** It is stopped after it, if nothing runs in it that Loft has started. */
  idleSeconds: Schema.Int,
}).annotate({ identifier: "NewMachine" });
type NewMachine = typeof NewMachine.Type;

/** What is there after a machine went to sleep: its programs too, or its disk alone. */
const Kept = Schema.Literals(["programs", "disk"]).annotate({ identifier: "Kept" });
type Kept = typeof Kept.Type;

/** What another size costs: nothing, or a restart. */
const Cost = Schema.Literals(["live", "restart"]).annotate({ identifier: "Cost" });

export const Printed = Schema.Union(
  [
    Schema.TaggedStruct("Started", {}).annotate({ title: "Started" }),
    Schema.TaggedStruct("Stdout", { bytes: Bytes }).annotate({ title: "Stdout" }),
    Schema.TaggedStruct("Stderr", { bytes: Bytes }).annotate({ title: "Stderr" }),
    Schema.TaggedStruct("Ended", { code: Schema.Int }).annotate({ title: "Ended" }),
  ],
  { mode: "oneOf" },
).annotate({ identifier: "Printed" });
export type Printed = typeof Printed.Type;

export const Received = Schema.Union(
  [
    Schema.TaggedStruct("Connected", {}).annotate({ title: "Connected" }),
    Schema.TaggedStruct("Bytes", { bytes: Bytes }).annotate({ title: "Bytes" }),
  ],
  { mode: "oneOf" },
).annotate({ identifier: "Received" });
export type Received = typeof Received.Type;

/**
 * `Missing`: there is no such machine, program or connection. `Refused`: it was tried and does not go. `Denied`: the
 * registry does not give the image, or not by this access. `Unavailable`: nobody knows, so try again.
 */
export class MachineProblem extends Schema.TaggedError<MachineProblem>()("MachineProblem", {
  reason: Schema.Literals(["Missing", "Refused", "Denied", "Unavailable"]).annotate({ identifier: "Reason" }),
  detail: Schema.String,
}) {}

/** What Loft asks of a server. The program calls Loft, and then answers. */
export class ProgramRpcs extends RpcGroup.make(
  Rpc.make("hello", { payload: Asked, success: Program }),
  /** Loft has let it in, and asks for machines from now on. */
  Rpc.make("welcome"),
  /** Loft hangs up after this. */
  Rpc.make("refuse", { payload: { why: Schema.String } }),
  /** Makes the next key, or tells the one that it has made. */
  Rpc.make("nextKey", { payload: Asked, success: NextKey, error: MachineProblem }),
  /** Loft knows it by this key now, and by the one before no more. */
  Rpc.make("keyTaken", { payload: { key: Schema.Uint8ArrayFromBase64 }, error: MachineProblem }),
  /** Another server takes over: it calls once more, and keeps this connection until it is closed. */
  Rpc.make("another"),
  /**
   * Has the program take the place of this one that Loft gives out by the name `file`, if it is signed with a key of Loft and
   * newer. It calls again by that; if it does not come up, the one before does, and says why.
   */
  Rpc.make("update", {
    payload: { file: Schema.String, sha256: Schema.String, signature: Schema.String },
    error: MachineProblem,
  }),
  /** Ends its service and removes all that it has there, machines too. */
  Rpc.make("leave", { error: MachineProblem }),
  Rpc.make("list", { success: Having, error: MachineProblem }),
  /** What a person lets all of its machines have together. Those that are awake stay so. */
  Rpc.make("limits", { payload: Together }),
  /** How the server does, with the room on the disk that its machines are on. */
  Rpc.make("vitals", { success: Vitals }),
  /** Answered once it runs, which may take as long as a large image. */
  Rpc.make("create", { payload: NewMachine, error: MachineProblem }),
  Rpc.make("wake", { payload: { id: MachineId }, error: MachineProblem }),
  Rpc.make("sleep", { payload: { id: MachineId }, success: Kept, error: MachineProblem }),
  /**
   * Makes it larger or smaller, by what is not `null`, and answers what that costs. Nothing is done if that is only asked,
   * or if it is a restart that may not be. One that sleeps has its new size once it wakes. A disk only grows.
   */
  Rpc.make("resize", {
    payload: {
      id: MachineId,
      cpus: Schema.NullOr(Schema.Int),
      memoryMb: Schema.NullOr(Schema.Int),
      diskMb: Schema.NullOr(Schema.Int),
      // Not in one word, as what reads this in Rust takes no words of a list.
      onlyAsks: Schema.Boolean,
      mayRestart: Schema.Boolean,
    },
    success: Cost,
    error: MachineProblem,
  }),
  Rpc.make("destroy", { payload: { id: MachineId }, error: MachineProblem }),
  /** Who stops reading ends the program. */
  Rpc.make("run", {
    payload: { id: MachineId, stream: StreamId, argv: Schema.Array(Schema.String) },
    success: Printed,
    error: MachineProblem,
    stream: true,
  }),
  /** To a port of the machine; `Refused` if nobody listens. Who stops reading closes it. */
  Rpc.make("connect", {
    payload: { id: MachineId, stream: StreamId, port: Schema.Int },
    success: Received,
    error: MachineProblem,
    stream: true,
  }),
  /** To a port of another host, from inside of the machine, which looks up its name; else as `connect`. */
  Rpc.make("reach", {
    payload: { id: MachineId, stream: StreamId, host: Schema.String, port: Schema.Int },
    success: Received,
    error: MachineProblem,
    stream: true,
  }),
  /** To a program or a connection, in the order in which they are asked. Answered once it is written there. */
  Rpc.make("send", { payload: { stream: StreamId, bytes: Bytes }, error: MachineProblem }),
  /** So many bytes more were read of a program or a connection, and as many may come again: see `WINDOW`. */
  Rpc.make("taken", { payload: { stream: StreamId, bytes: Schema.Int } }),
  /** Nothing more is sent. */
  Rpc.make("end", { payload: { stream: StreamId }, error: MachineProblem }),
) {}
