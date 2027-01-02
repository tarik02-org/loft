import { OWN_STORE, storeOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { ON_CARD, SecretKind, isBroken } from "@loft/domain/Secret";
import type { Secret, SecretUse, TroubleKind } from "@loft/domain/Secret";
import { ZoneId } from "@loft/domain/Zone";
import { isIn, isInNone } from "@loft/domain/Zones";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Schema from "effect/Schema";

export const SECRET_KINDS: Readonly<Record<SecretKind, string>> = {
  secret: "Tokens",
  login: "Logins",
  ssh: "SSH keys",
  age: "age keys",
  gpg: "GPG keys",
  oauth: "Signed-in accounts",
  headers: "Provider headers",
  webhook: "Webhooks",
  oauthClient: "OAuth apps",
  apiToken: "API tokens for Loft",
  password: "Your password",
  variable: "Server variables",
};

/** The same for one of them. */
export const SECRET_KIND: Readonly<Record<SecretKind, string>> = {
  secret: "Token",
  login: "Login",
  ssh: "SSH key",
  age: "age key",
  gpg: "GPG key",
  oauth: "Signed-in account",
  headers: "Headers",
  webhook: "Webhook",
  oauthClient: "OAuth app",
  apiToken: "API token for Loft",
  password: "Password",
  variable: "Server variable",
};

/** What is wrong, in a word or two. */
export const TROUBLES: Readonly<Record<TroubleKind, string>> = {
  unreadable: "Unreadable",
  over: "Expired",
  refused: "Refused",
  notRenewed: "Not renewed",
  ending: "Expires soon",
  sameValue: "Duplicate",
  noZone: "No zone",
  moreZones: "More zones than needed",
  unused: "Not used",
  idle: "Not used lately",
};

export const IN_NO_ZONE = "none";

/** Which are shown. Empty texts leave nothing out. */
export const SecretFilter = Schema.Struct({
  words: Schema.String,
  kind: Schema.Union([SecretKind, Schema.Literal("")]),
  zone: Schema.Union([ZoneId, Schema.Literals([IN_NO_ZONE, ""])]),
  use: Schema.Literals(["", "used", "unused"]),
  state: Schema.Literals(["", "broken", "trouble"]),
  /** The name of what keeps it, or that with a folder there: `bitwarden/Work`. */
  keptIn: Schema.String,
  /** The project that it belongs to. */
  project: Schema.Union([ProjectId, Schema.Literal("")]),
});
export type SecretFilter = typeof SecretFilter.Type;

const { compare } = new Intl.Collator();

/** Whether something here was set up with it, or anything has ever used it. */
const isUsed = ({ users, uses }: Secret): boolean =>
  users.some(({ needsIt }) => needsIt) || uses === null || uses.length > 0;

/** What keeps a secret. All that is in no vault is in Loft. */
const keeperOf = ({ ref, keptIn }: Pick<Secret, "ref" | "keptIn">): string =>
  ref === null || keptIn === undefined ? OWN_STORE : storeOf(ref);
const folderIn = (keeper: string, folder: string) => `${keeper}/${folder}`;
const isKeptIn = (secret: Secret, wanted: string): boolean => {
  const keeper = keeperOf(secret);
  return keeper === wanted || (secret.folders ?? []).some((folder) => folderIn(keeper, folder) === wanted);
};

export interface Keeper {
  /** As `SecretFilter` has it. */
  readonly name: string;
  readonly folders: ReadonlyArray<{ readonly name: string; readonly title: string }>;
}

/** What keeps some of them, Loft first, with the folders that have a part of what is there. */
export const keepersOf = (secrets: ReadonlyArray<Secret>): ReadonlyArray<Keeper> => {
  const byKeeper = Map.groupBy(secrets, keeperOf);
  return [...byKeeper]
    .map(([name, kept]) => {
      const counts = new Map<string, number>();
      for (const folder of kept.flatMap(({ folders = [] }) => [...new Set(folders)])) {
        counts.set(folder, (counts.get(folder) ?? 0) + 1);
      }
      const folders = [...counts].flatMap(([title, count]) =>
        count === kept.length ? [] : [{ name: folderIn(name, title), title }],
      );
      return { name, folders: folders.toSorted((one, other) => compare(one.title, other.title)) };
    })
    .toSorted(
      (one, other) =>
        Number(other.name === OWN_STORE) - Number(one.name === OWN_STORE) || compare(one.name, other.name),
    );
};

const hasWords = ({ name, description, users }: Secret, title: string, words: string): boolean =>
  SearchWords.areIn([title, name, description, ...users.map((user) => user.name)].join("\n"), SearchWords.of(words));

const rank = ({ troubles, keptIn }: Secret) =>
  troubles.some(isBroken) ? 0 : troubles.length > 0 ? 1 : keptIn === undefined ? 2 : 3;

/**
 * Those that a person wants to see: first what does not work, then what is worth a look, and at the end what a vault
 * keeps, which may be thousands. `titleOf` is what a secret is called on the page.
 */
export const shownSecrets = (
  secrets: ReadonlyArray<Secret>,
  { words, kind, zone, use, state, keptIn, project }: SecretFilter,
  titleOf: (secret: Secret) => string,
): ReadonlyArray<Secret> => {
  return secrets
    .filter(
      (secret) =>
        (kind === "" || secret.kind === kind) &&
        (keptIn === "" || isKeptIn(secret, keptIn)) &&
        (project === "" || secret.projectId === project) &&
        (zone === "" ||
          (secret.zones !== null &&
            (zone === IN_NO_ZONE ? isInNone(secret.zones) : isIn(secret.zones, ZoneId.make(zone))))) &&
        (use === "" || isUsed(secret) === (use === "used")) &&
        (state === "" || secret.troubles.some((trouble) => state === "trouble" || isBroken(trouble))) &&
        hasWords(secret, titleOf(secret), words),
    )
    .map((secret) => ({ secret, rank: rank(secret), title: titleOf(secret) }))
    .toSorted((one, other) => one.rank - other.rank || compare(one.title, other.title))
    .map(({ secret }) => secret);
};

/** The accounts that were signed in by an app come right below it, where both are shown. */
export function belowApps(secrets: ReadonlyArray<Secret>): {
  readonly inOrder: ReadonlyArray<Secret>;
  /** Those that are below one. */
  readonly within: ReadonlySet<CredentialRef>;
} {
  const accountsOf = ({ kind, users }: Secret): ReadonlyArray<Secret> =>
    kind === "oauthClient"
      ? secrets.filter(({ ref }) => ref !== null && users.some(({ place }) => place.row === ref))
      : [];
  const within = new Set(secrets.flatMap(accountsOf).flatMap(({ ref }) => ref ?? []));
  return {
    inOrder: secrets.flatMap((secret) =>
      secret.ref !== null && within.has(secret.ref) ? [] : [secret].concat(accountsOf(secret)),
    ),
    within,
  };
}

/** What was set up with it, in a few words. */
export const usersOf = ({ users }: Pick<Secret, "users">): string | undefined => {
  const [first, ...more] = users.filter(({ needsIt }) => needsIt);
  return first === undefined
    ? undefined
    : `Used by ${first.name}${more.length === 0 ? "" : ` and ${more.length} more`}`;
};

/** What a credential is, what uses it and whether it works, for a line of a list, as far as that is known yet. */
export function credentialSaid(kind: SecretKind | undefined, secret: Secret | undefined): string {
  const broken = secret?.troubles.find(isBroken);
  return [
    ...(kind === undefined ? [] : [SECRET_KIND[kind]]),
    ...(broken === undefined ? [] : [TROUBLES[broken.kind]]),
    ...(secret === undefined ? [] : [usersOf(secret) ?? "Not used yet"]),
  ].join(" · ");
}

/** What used it, without the thread. */
const describeUse = ({ by, at }: Pick<SecretUse, "by" | "at">): string => {
  switch (by) {
    case "command":
      return `An agent's command in ${at}`;
    case "commits":
      return `Agents' commits in ${at}`;
    case "copied":
      return at === ON_CARD ? "You showed or copied it in a thread" : "You showed or copied it";
    case "page":
      return `Loft filled it in on ${at}`;
    case "reveal":
      return "An agent read the value";
    case "copiedTo":
      return `An agent copied it to ${at}`;
    case "environment":
      return `Connecting to ${at}`;
    case "mcpServer":
      return `Loft signed in to the MCP server ${at}`;
    case "provider":
      return `A request to a model from ${at}`;
    case "plugin":
      return `The plugin “${at}”`;
    case "skills":
      return `Loft read skills from ${at}`;
    case "archives":
      return `Files and archives in ${at}`;
    case "updates":
      return "Loft checked for updates";
    case "signIn":
      return `Loft signed in for ${at}, or renewed the sign-in`;
    case "request":
      return at === "" ? "A request to Loft" : `A request from ${at}`;
    case "unknown":
      return "Used before Loft recorded by what";
  }
};

interface UsesOfOneKind {
  readonly what: string;
  readonly uses: ReadonlyArray<SecretUse>;
}

/** The uses by what was done, so that this is said once. The kind that was the last comes first, as each of its uses does. */
export const usesByWhat = (uses: ReadonlyArray<SecretUse>): ReadonlyArray<UsesOfOneKind> =>
  [...Map.groupBy(uses, describeUse)].map(([what, alike]) => ({ what, uses: alike }));
