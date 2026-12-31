import { CredentialRef } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { remotePlace } from "@loft/domain/Repository";
import * as Schema from "effect/Schema";

import { AccountId, RepositoryName } from "./contract/Forge.ts";
import { pathOn } from "./pages.ts";

/** The name and the password that an address has in it: `mira:s3cret`. */
const signInOf = ({ href }: Pick<URL, "href">): string => /^\w+:\/\/([^/]*)@/.exec(href)?.[1] ?? "";

/** What git may be given to clone: no file of that machine, no program, no option, and no password. */
const isRemote = (text: string): boolean => {
  const url = URL.parse(text);
  if (url !== null && /^(?:https?|ssh):$/.test(url.protocol)) {
    const signsIn = signInOf(url);
    return (url.protocol === "ssh:" ? !signsIn.includes(":") : signsIn === "") && remotePlace(text) !== undefined;
  }
  // git@host:acme/app.git
  return /^[\w.-]+@[\w.-]+:[^\s:]+$/.test(text) && !text.startsWith("-");
};
const Remote = Schema.String.check(Schema.makeFilter(isRemote, { message: "This is not the address of a repository" }));

/** The name of a folder that is made. */
export const FolderName = Schema.NonEmptyString.check(
  Schema.makeFilter((name: string) => !/[/\\\0]/.test(name) && !/^\.{1,2}$/.test(name), {
    message: "This is no name for a folder",
  }),
);
export const isFolderName = Schema.is(FolderName);

/** One that somebody can clone with an account. */
export const Cloneable = Schema.Struct({
  accountId: AccountId,
  repository: RepositoryName,
  /** For git, over HTTPS. */
  remote: Schema.String,
  isPublic: Schema.Boolean,
  /** In milliseconds since the epoch. */
  changedAt: Schema.Finite,
});
export type Cloneable = typeof Cloneable.Type;

export const Cloneables = Schema.Struct({
  /** The last changed first. */
  repositories: Schema.Array(Cloneable),
  /** Of the accounts whose hosts did not answer. */
  problems: Schema.Array(Schema.Struct({ accountId: AccountId, detail: Schema.String })),
});
export type Cloneables = typeof Cloneables.Type;

/** Git would take one with a dash before it for an option. */
const BranchName = Schema.NonEmptyString.check(Schema.isPattern(/^[^-]/));

/** For an address over SSH, the key that a person has chosen: it is tried where those that are there are refused. */
const key = Schema.optionalKey(CredentialRef);

/** Whose branches are wanted, and where git is to ask for them. */
export const BranchesOf = Schema.Struct({ environmentId: EnvironmentId, remote: Remote, key });
export type BranchesOf = typeof BranchesOf.Type;

export const NewClone = Schema.Struct({
  environmentId: EnvironmentId,
  /** The folder that it goes into, by its full path. It is made if it is not there. */
  folder: Schema.NonEmptyString,
  name: FolderName,
  remote: Remote,
  /** The one that is checked out; the main one without it. */
  branch: Schema.optionalKey(BranchName),
  key,
});
export type NewClone = typeof NewClone.Type;

export const CloneStep = Schema.Union([
  /** What git says that it does; nothing before it has said something. */
  Schema.TaggedStruct("Works", { what: Schema.NullOr(Schema.String), percent: Schema.NullOr(Schema.Int) }),
  /** The full path of the folder. */
  Schema.TaggedStruct("Cloned", { path: Schema.String }),
]);
export type CloneStep = typeof CloneStep.Type;

export class CloneProblem extends Schema.TaggedError<CloneProblem>()("CloneProblem", {
  /**
   * - `Same`: there is a folder of that name, which is a checkout of the same repository.
   * - `Taken`: there is something else of that name, or a file on the way there.
   * - `NotFound`: the host has no such repository, or does not show it.
   * - `NeedsKey`: the host lets in none of the SSH keys that it was asked with.
   */
  reason: Schema.Literals(["Same", "Taken", "NotFound", "NeedsKey", "Failed"]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}
export const isCloneProblem = Schema.is(CloneProblem);

/** The SSH keys of Loft that a person can choose from for an environment. */
export const KeysThere = Schema.Struct({
  /** Whether any can be given there. */
  canBeGiven: Schema.Boolean,
  keys: Schema.Array(Schema.Struct({ ref: CredentialRef, description: Schema.String })),
});
export type KeysThere = typeof KeysThere.Type;

/** A kind of host as far as addresses of its repositories are known by it. */
interface KnownHost {
  readonly address: string;
  /** `Forge.repositories`. */
  readonly repositories?: string | undefined;
}

export interface Pasted {
  readonly remote: string;
  /** For people, without what all addresses have: `github.com/acme/app`. */
  readonly name: string;
}

const named = (remote: string): Pasted | undefined => {
  const place = remotePlace(remote);
  return place === undefined || !isRemote(remote) ? undefined : { remote, name: `${place.host}/${place.path}` };
};

/**
 * The repository that an address is of, as git takes it: also that of any page in one, on hosts that are known. A name
 * and a password in it are left out: git would write them down.
 */
export function pastedIn(text: string, hosts: ReadonlyArray<KnownHost>): Pasted | undefined {
  const words = text.trim();
  const url = URL.parse(words);
  if (url === null || !/^(?:https?|ssh):$/.test(url.protocol)) {
    return named(words);
  }
  if (url.protocol === "ssh:") {
    const [name = ""] = signInOf(url).split(":");
    return named(url.href.replace(`${signInOf(url)}@`, name === "" ? "" : `${name}@`));
  }
  const page = `${url.protocol}//${url.host}${url.pathname}`;
  for (const { address, repositories } of hosts) {
    const path = pathOn(address, page);
    if (path !== undefined && repositories !== undefined) {
      const { repository } = new RegExp(repositories).exec(path)?.groups ?? {};
      return repository === undefined ? undefined : named(`${address}/${repository.replace(/\.git$/, "")}.git`);
    }
  }
  return named(page.replace(/\/+$/, ""));
}

export const isOverSsh = (remote: string): boolean => !/^https?:/.test(remote);
export const hostOf = (remote: string): string => remotePlace(remote)?.host ?? "";

/** The same repository over HTTPS, if its host is one of these. */
export function overHttps(remote: string, hosts: ReadonlyArray<KnownHost>): Pasted | undefined {
  const place = remotePlace(remote);
  const host = hosts.find(
    ({ address, repositories }) => repositories !== undefined && new URL(address).hostname === place?.host,
  );
  return host === undefined || place === undefined ? undefined : pastedIn(`${host.address}/${place.path}`, [host]);
}

/** What its folder is called, as git calls it. */
export const folderOf = (remote: string): string => remotePlace(remote)?.path.replace(/^.*\//, "") ?? "";
