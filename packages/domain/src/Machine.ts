import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";
import { CopyRule } from "./FileSettings.ts";
import { ShownRoom } from "./Room.ts";
import { MachineSize, MachineSpec, MostSize, ProviderId, TemplateId } from "./Template.ts";
import { ProjectId } from "./Project.ts";
import { ThreadId } from "./Thread.ts";

/** The ways a credential can be given to what runs in a machine. */
export const CredentialWay = Schema.Literals([
  /** An SSH agent behind a socket: the key itself stays on the server. */
  "agent",
  /** A variable in the environment of one command. */
  "environment",
]);
export type CredentialWay = typeof CredentialWay.Type;

/** What a provider is able to do. Loft asks for nothing else, and says it to people before it matters. */
export const Abilities = Schema.Struct({
  /** A machine that sleeps keeps its memory, and so its programs. */
  suspend: Schema.Boolean,
  /** It keeps its disk. One without either goes from being awake straight into an archive. */
  keepsDisk: Schema.Boolean,
  /** What of the size of a machine it can change; nothing without it. A disk only grows. */
  resize: Schema.optionalKey(Schema.Array(Schema.Literals(["cpus", "memoryMb", "diskGb"]))),
});
export type Abilities = typeof Abilities.Type;

/** Who makes environments, as far as it is there now. */
export const ShownProvider = Schema.Struct({
  id: ProviderId,
  name: Schema.String,
  /** A person has turned it off: nothing is made there, and none of its environments is reached. */
  isOff: Schema.optionalKey(Schema.Literal(true)),
  can: Abilities,
  /** What a person lets each of its environments have. */
  most: Schema.optionalKey(MostSize),
  gives: Schema.Array(CredentialWay),
  /** What becomes of files that agents show from its environments, if their template does not say. */
  copies: CopyRule,
  /** How many environments it made that are not deleted. */
  made: Schema.Int,
  /** Why it did not answer when it was last asked. */
  problem: Schema.NullOr(Schema.String),
  /** Since when that is so, or that it answers, in milliseconds since the epoch; nothing before it was asked. */
  since: Schema.NullOr(Schema.Finite),
  /** What Loft does so that its disk does not become full, or did last. */
  room: Schema.optionalKey(ShownRoom),
  /** Those that sleep there go into the archive one by one, or not yet, as its disk is almost full. */
  queue: Schema.optionalKey(Schema.Literals(["one", "wait"])),
});
export type ShownProvider = typeof ShownProvider.Type;

/**
 * - `requested`: it is being made, or could not be.
 * - `hot`: it runs.
 * - `cold`: it sleeps, and nothing of its disk is lost.
 * - `archived`: only its folders are left, in a store of files.
 * - `lost`: the provider does not have it any more.
 */
export const MachineState = Schema.Literals(["requested", "hot", "cold", "archived", "lost", "deleted"]);
export type MachineState = typeof MachineState.Type;

/** What a person can ask of an environment that Loft made. */
export const WantedState = Schema.Literals(["hot", "cold", "archived"]);
export type WantedState = typeof WantedState.Type;

/** What can wait for its turn: `renewed` is brought to what its template says by then. */
export const QueuedTo = Schema.Literals(["cold", "archived", "deleted", "renewed"]);
export type QueuedTo = typeof QueuedTo.Type;

/** What is only there in a checkout of a sandbox, as it was last looked at. */
export const UnsavedWork = Schema.Struct({
  /** Its top folder. */
  path: Schema.String,
  /** Whether files there are not committed as they are. */
  hasChanges: Schema.Boolean,
  /** How many branches end in commits that no remote has. Nothing if git did not say what is there. */
  unpushed: Schema.NullOr(Schema.Int),
  /** The repository has no remote, so all of it is only there. */
  hasNoRemote: Schema.optionalKey(Schema.Literal(true)),
});
export type UnsavedWork = typeof UnsavedWork.Type;

/** What is behind an environment that Loft made, by the same ID. People and agents are told of the environment only. */
export const Machine = Schema.Struct({
  environmentId: EnvironmentId,
  spec: MachineSpec,
  /** What its template said when it was made, or updated last. */
  fromTemplate: MachineSpec,
  /** It is being made anew, as its template says by now. */
  isRenewing: Schema.optionalKey(Schema.Literal(true)),
  /** Gone with it, unless it is kept. None for one that was made for no project, or whose project is gone. */
  projectId: Schema.NullOr(ProjectId),
  /** It stays without its thread, and is never deleted by itself. */
  kept: Schema.Boolean,
  state: MachineState,
  /** Something else than `state` while it is on its way there. */
  wanted: Schema.Union([WantedState, Schema.Literal("deleted")]),
  /** Whether the programs in it live through its sleep: this one, or the next. */
  keepsPrograms: Schema.Boolean,
  /** What made it is not there, as its plugin is off, or that itself. Nothing happens to it until that is back. */
  isAway: Schema.Boolean,
  /** What the plugin says of that, where it is there itself. */
  whyAway: Schema.optionalKey(Schema.String),
  /** It is away as a person has turned off what made it. */
  isOff: Schema.optionalKey(Schema.Literal(true)),
  /** Why it does not get where it should. */
  problem: Schema.NullOr(Schema.String),
  /** What was last stored of its folders, and how large that is in bytes. */
  archive: Schema.NullOr(Schema.Struct({ at: Schema.Finite, size: Schema.Int })),
  /** It was archived as its server had too little room. */
  isEarly: Schema.optionalKey(Schema.Literal(true)),
  /** It stays awake until then, in milliseconds since the epoch. */
  heldUntil: Schema.NullOr(Schema.Finite),
  /** What becomes of it if nothing happens there. */
  next: Schema.NullOr(Schema.Struct({ state: Schema.Literals(["cold", "archived", "deleted"]), at: Schema.Finite })),
  /** What a person has asked of it with others, until its turn comes, or why that was not done then. */
  queued: Schema.optionalKey(Schema.Struct({ to: QueuedTo, refused: Schema.NullOr(Schema.String) })),
  /** Left out while it is awake, or if nobody could look before it slept. */
  unsaved: Schema.optionalKey(Schema.Array(UnsavedWork)),
  /** How much of its server's disk it takes, in bytes, where that says so. */
  takes: Schema.optionalKey(Schema.Finite),
  /** How much room it needs there to wake, in bytes, where that is more. */
  toWake: Schema.optionalKey(Schema.Finite),
});
export type Machine = typeof Machine.Type;

/** A person has read what it costs to have one more awake than may be, and wants it. Nothing where an agent asks. */
const anyway = Schema.optionalKey(Schema.Literal(true));

export const NewMachine = Schema.Struct({
  templateId: TemplateId,
  /** Attached there, and gone with it. Without one it is kept. */
  projectId: Schema.NullOr(ProjectId),
  /** For that thread of the project and its subagents alone. */
  threadId: Schema.optionalKey(ThreadId),
  anyway,
});
export type NewMachine = typeof NewMachine.Type;

/** What is left out stays as it is. */
export const UpdateMachine = Schema.Struct({
  wanted: Schema.optionalKey(WantedState),
  /** Not `false` for one without a project, which nothing else keeps. */
  kept: Schema.optionalKey(Schema.Boolean),
  heldUntil: Schema.optionalKey(Schema.NullOr(Schema.Finite)),
  anyway,
});
export type UpdateMachine = typeof UpdateMachine.Type;

/** What is asked of many at once. `kept` and `released` are done at once, and all else a few at a time. */
export const ChangeMany = Schema.Struct({
  environmentIds: Schema.Array(EnvironmentId),
  to: Schema.Literals([...QueuedTo.literals, "kept", "released"]),
  /** What `renewed` may cost each. One that costs more by then is left as it is. */
  may: Schema.optionalKey(Schema.Literals(["restart", "anew"])),
});
export type ChangeMany = typeof ChangeMany.Type;

/** What another size costs: nothing, as what runs goes on, or a restart, which ends all that runs. */
export const ResizeCost = Schema.Literals(["live", "restart"]);
export type ResizeCost = typeof ResizeCost.Type;

export const ResizeMachine = Schema.Struct({
  size: MachineSize,
  /** What it may cost. With `ask`, only that is answered. */
  may: Schema.Literals(["ask", ...ResizeCost.literals]),
});
export type ResizeMachine = typeof ResizeMachine.Type;

/** What it costs to bring one to what its template says by now: `anew`, if all but its folders is lost. */
export const RenewCost = Schema.Literals([...ResizeCost.literals, "anew"]);
export type RenewCost = typeof RenewCost.Type;

export const RenewMachine = Schema.Struct({
  /** What it may cost. With `ask`, only that is answered. */
  may: Schema.Literals(["ask", ...RenewCost.literals]),
});
export type RenewMachine = typeof RenewMachine.Type;
