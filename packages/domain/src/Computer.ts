import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";

/** What this Loft speaks with Loft Link. */
export const LINK_PROTOCOL = 1;

/** What agents may do in a folder there. `none` closes something in a folder that they read, and may also be a file. */
export const FolderAccess = Schema.Literals(["write", "read", "none"]);
export type FolderAccess = typeof FolderAccess.Type;

/** What a person allowed at their computer. It is kept there: Loft is told of it and can change none of it. */
export const ComputerRules = Schema.Struct({
  folders: Schema.Array(Schema.Struct({ path: Schema.String, access: FolderAccess })),
  network: Schema.Literals(["off", "list", "on"]),
  /** What is let through with `list`: `github.com`, or `*.github.com` for all below it. */
  sites: Schema.Array(Schema.String),
});
export type ComputerRules = typeof ComputerRules.Type;

/** A file, or a folder with all in it, that somebody dropped into a conversation. Agents may read it, and nothing else. */
export const ComputerTicket = Schema.Struct({
  /** Where it really is. */
  path: Schema.String,
  /** Whether commands there do not see it yet, as they run in a sandbox that began before it. */
  waits: Schema.Boolean,
});
export type ComputerTicket = typeof ComputerTicket.Type;

/** With one slash at its end, on any system. */
const asFolder = (path: string) => `${path.replaceAll("\\", "/").replace(/\/+$/, "")}/`;
/** What agents may do at a path there, which the narrowest folder that holds it says; nothing if none does. */
export const accessAt = ({ folders }: Pick<ComputerRules, "folders">, path: string): FolderAccess | undefined =>
  folders
    .filter((folder) => asFolder(path).startsWith(asFolder(folder.path)))
    .toSorted((one, other) => asFolder(other.path).length - asFolder(one.path).length)[0]?.access;
/** Whether agents may read a path there. */
export const isGiven = (rules: Pick<ComputerRules, "folders">, path: string): boolean =>
  (accessAt(rules, path) ?? "none") !== "none";

/** What a path there is, or is in, of all that was dropped into conversations. */
export const ticketOf = <Ticket extends Pick<ComputerTicket, "path">>(
  tickets: ReadonlyArray<Ticket>,
  path: string,
): Ticket | undefined => tickets.find((ticket) => asFolder(path).startsWith(asFolder(ticket.path)));

/** Somebody's own computer, on which Loft Link runs. It is an environment, and this is what else is known of it. */
export const Computer = Schema.Struct({
  environmentId: EnvironmentId,
  /** Its public one, by which the desktop app knows the computer that it runs on. */
  key: Schema.String,
  /** As Rust calls it: `macos`, `linux`. */
  system: Schema.String,
  arch: Schema.String,
  /** `Away` is asleep, off or without a network. `Left` was removed at the computer, and does not come back. */
  state: Schema.Literals(["Connected", "Away", "Left"]),
  /** When it was last there, in milliseconds since the epoch. */
  seenAt: Schema.Finite,
  /** By whom nothing begins there. Loft cannot end what somebody paused at the computer. */
  paused: Schema.NullOr(Schema.Literals(["here", "loft"])),
  /** Why nothing can run there, or not in each of the folders, in words for a person. */
  trouble: Schema.NullOr(Schema.String),
  /** As it last said. Nothing before it said any. */
  rules: Schema.NullOr(ComputerRules),
  /** Of Loft Link there. Nothing before it said any. */
  version: Schema.NullOr(Schema.String),
  /** A newer one that this Loft gives out, if there is one. */
  update: Schema.NullOr(
    Schema.Struct({
      version: Schema.String,
      /**
       * `Loft` sends it, which is taken only if it is signed. `Command` is for a person there, where it is not signed or no
       * service runs. One too old for either gets it with the command that adds a computer.
       */
      by: Schema.Literals(["Loft", "Command", "Connecting"]),
      /** Somebody wants it there. A computer that is away gets it if it is back within a day. */
      isAsked: Schema.Boolean,
      /** Why it did not come there the last time, in words for a person. */
      problem: Schema.NullOr(Schema.String),
    }),
  ),
  /** `isUsed` once a message with it was sent. */
  tickets: Schema.Array(Schema.Struct({ ...ComputerTicket.fields, isUsed: Schema.Boolean })),
});
export type Computer = typeof Computer.Type;

/** What a person runs on a computer to add it, and what has come of that. */
export const Invitation = Schema.Union([
  /** Nobody has asked for a word, or it has run out. */
  Schema.TaggedStruct("None", {}),
  /** Until then, in milliseconds since the epoch. The word itself is only told once. */
  Schema.TaggedStruct("Waiting", { until: Schema.Finite }),
  Schema.TaggedStruct("Used", {
    environmentId: EnvironmentId,
    name: Schema.String,
    system: Schema.String,
    /** Where it called from, as far as one can tell. */
    address: Schema.String,
  }),
]);
export type Invitation = typeof Invitation.Type;

/** A computer that calls, and that nobody has allowed yet. Anybody can have one call: the code says which is one's own. */
export const WaitingComputer = Schema.Struct({
  key: Schema.String,
  /** What it calls itself, cut to one plain line. It says nothing of who has it. */
  name: Schema.String,
  system: Schema.String,
  arch: Schema.String,
  /** The computer shows the same one. */
  code: Schema.String,
});
export type WaitingComputer = typeof WaitingComputer.Type;
