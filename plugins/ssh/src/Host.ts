import { CredentialRef } from "@loft/domain/Credential";
import type { CredentialKind } from "@loft/domain/Credential";
import { nameIn } from "@loft/domain/limits";
import type { NameShape } from "@loft/domain/limits";
import { TerminalId } from "@loft/domain/Terminal";
import { Zones } from "@loft/domain/Zones";
import * as Schema from "effect/Schema";

export const HostId = Schema.String.pipe(Schema.brand("HostId"));
export type HostId = typeof HostId.Type;

export const USUAL_PORT = 22;

/** Settings and `ssh` call it by that. */
export const HOST_NAME: NameShape = {
  pattern: "[A-Za-z0-9][A-Za-z0-9_.\\-]*",
  maxLength: 60,
  title: "Letters, digits, dots, dashes and underscores",
};
/** What stands in the config of `ssh` as it is: nothing there that this could be taken for. */
const WORD: Omit<NameShape, "title"> = { pattern: "[^\\s\"'\\\\%#,\\-][^\\s\"'\\\\%#,]*", maxLength: 255 };
export const ADDRESS: NameShape = { ...WORD, title: "A name or an IP address" };
export const USER: NameShape = { ...WORD, title: "A user name, without spaces and quotes" };

const said = {
  /** What people, agents and settings call it. */
  name: nameIn(HOST_NAME),
  address: nameIn(ADDRESS),
  port: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 65_535 })),
  user: nameIn(USER),
  /** A key, or a login with the password. Without one, the host asks in the terminal. */
  credential: Schema.NullOr(CredentialRef),
  /**
   * The hosts that it is reached through, as `ssh -J` has them: Loft reaches the first one itself. It is the whole way:
   * what these are reached through themselves does not count here.
   */
  jumpIds: Schema.Array(HostId),
  group: Schema.NullOr(Schema.NonEmptyString),
  /** What it is for: agents read it. */
  about: Schema.String,
  /** Whose threads may use it. */
  zones: Zones,
};
export const SaveHost = Schema.Struct({ id: Schema.NullOr(HostId), ...said });
export type SaveHost = typeof SaveHost.Type;

/** One of a config: those that it is reached through are others of these, or some that are there, by their names. */
export const NewHost = Schema.Struct({
  name: said.name,
  address: said.address,
  port: said.port,
  user: said.user,
  credential: said.credential,
  jumps: Schema.Array(Schema.String),
  group: said.group,
  about: said.about,
  zones: said.zones,
});
export type NewHost = typeof NewHost.Type;

/** A server that a person looks after. Loft signs in there, and leaves nothing. */
export const Host = Schema.Struct({
  id: HostId,
  ...said,
  /** Whether a person has trusted the key that it showed. */
  isTrusted: Schema.Boolean,
});
export type Host = typeof Host.Type;

/** The hosts that one goes through to a host, the first one first. */
export const hopsTo = <One extends Pick<Host, "id">>(
  hosts: ReadonlyArray<One>,
  { jumpIds }: Pick<Host, "jumpIds">,
): ReadonlyArray<One> => jumpIds.flatMap((id) => hosts.find((one) => one.id === id) ?? []);

/** Those that go through a host on their way. */
export const behind = <One extends Pick<Host, "jumpIds">>(hosts: ReadonlyArray<One>, id: HostId): ReadonlyArray<One> =>
  hosts.filter(({ jumpIds }) => jumpIds.includes(id));

/** The kinds of credentials that sign in somewhere. */
export const SIGNS_IN: ReadonlyArray<CredentialKind> = ["ssh", "login"];

/** One as a config of `ssh` has it. */
export const FoundHost = Schema.Struct({
  name: Schema.String,
  address: Schema.String,
  port: Schema.Int,
  /** Nothing where the config leaves it to who runs `ssh`. */
  user: Schema.NullOr(Schema.String),
  /** The names of all that it is reached through, the first one first. */
  jumps: Schema.Array(Schema.String),
  /** The file that the key is in, which the config only names. */
  keyFile: Schema.NullOr(Schema.String),
  /** Why Loft cannot have it. */
  whyNot: Schema.NullOr(Schema.String),
});
export type FoundHost = typeof FoundHost.Type;

/** A shell on a host. */
export const Shell = Schema.Struct({
  /** Of its tab, or any for the page of the host. */
  id: Schema.String,
  hostId: HostId,
  terminalId: TerminalId,
  isPage: Schema.Boolean,
});
export type Shell = typeof Shell.Type;

/** What a host shows, for a person who compares it with what they know. */
export const ShownKey = Schema.Struct({
  hostId: HostId,
  /** As a file of known hosts has it, without the name. */
  key: Schema.String.check(Schema.isPattern(/^[a-z0-9@.-]+ [A-Za-z0-9+/]+=*$/)),
  fingerprint: Schema.String,
  /** Another one was trusted before. */
  isChanged: Schema.Boolean,
});
export type ShownKey = typeof ShownKey.Type;

export class HostProblem extends Schema.TaggedError<HostProblem>()("HostProblem", { detail: Schema.String }) {
  override get message(): string {
    return this.detail;
  }
}
/** A person has to look at the key of one on the way, or of the host itself. */
export class HostUntrusted extends Schema.TaggedError<HostUntrusted>()("HostUntrusted", { host: Schema.String }) {
  override get message(): string {
    return `The host key of ${this.host} isn't trusted yet`;
  }
}
