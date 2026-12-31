import type { Connections } from "@loft/domain/Connection";
import type { Credential, CredentialKind, CredentialRef } from "@loft/domain/Credential";
import type { Reason } from "@loft/utils/Reason";
import type { ProjectId } from "@loft/domain/Project";
import * as FreeName from "@loft/utils/FreeName";
import * as Listed from "@loft/utils/Listed";
import * as SearchWords from "@loft/utils/SearchWords";
import * as Effect from "effect/Effect";

// What `CredentialField.tsx` offers, and how one that is made there comes to be.

const KINDS: Readonly<Record<CredentialKind, { readonly name: string; readonly one: string }>> = {
  secret: { name: "Token", one: "a token" },
  login: { name: "Login", one: "a login" },
  ssh: { name: "SSH key", one: "an SSH key" },
  age: { name: "age key", one: "an age key" },
  gpg: { name: "GPG key", one: "a GPG key" },
  oauth: { name: "Signed-in account", one: "a signed-in account" },
};

/** Why a credential cannot be used where such kinds are wanted; nothing if it can. */
export const otherKind =
  (kinds: ReadonlyArray<CredentialKind>, { connections }: Pick<Connections, "connections">) =>
  ({ kind, ref }: Credential): string | undefined => {
    if (kind === "oauth" && !connections.some((connection) => connection.ref === ref)) {
      return "This OAuth token only works at the service it is from";
    }
    // A sign-in goes with the rest, so it is not worth a word.
    const wanted = kinds.filter((one) => one !== "oauth" || kinds.length === 1).map((one) => KINDS[one].one);
    return kinds.includes(kind) ? undefined : `${KINDS[kind].name}, not ${Listed.or(wanted)}`;
  };

const NO_PROJECTS: ReadonlyArray<ProjectId> = [];
/** Without those that are only for a conversation or for another project, which nothing else can use. */
export const lasting = (credentials: ReadonlyArray<Credential>, projectIds: ReadonlyArray<ProjectId> = NO_PROJECTS) =>
  credentials.filter(
    ({ isOfThread, projectId }) => isOfThread !== true && (projectId === undefined || projectIds.includes(projectId)),
  );

export interface Offered {
  readonly credential: Credential;
  readonly title: string;
  /** Why it cannot be chosen. */
  readonly why: string | undefined;
}

interface Asked {
  readonly words: string;
  readonly titleOf: (credential: Credential) => string;
  readonly whyNot: (credential: Credential) => string | undefined;
}

/** Those that fit, and after them those that do not, for who looks for one by its name and would miss it. */
export const offeredOf = (
  credentials: ReadonlyArray<Credential>,
  { words, titleOf, whyNot }: Asked,
): ReadonlyArray<Offered> => {
  const wanted = SearchWords.of(words);
  const has = (text: string) => SearchWords.areIn(text, wanted);
  return credentials
    .map((credential): Offered => ({ credential, title: titleOf(credential), why: whyNot(credential) }))
    .filter(({ credential: { ref, kind, description }, title, why }) =>
      why === undefined
        ? has([title, ref, description, KINDS[kind].name].join("\n"))
        : wanted.length > 0 && has(`${title}\n${ref}`),
    )
    .toSorted(
      (one, other) =>
        Number(one.why !== undefined) - Number(other.why !== undefined) || one.title.localeCompare(other.title),
    );
};

const LONGEST_NAME = 60;

/** A name for a new one, after what it is for, that none of the others has. */
export const newCredentialName = (wanted: string, taken: ReadonlySet<string>): string => {
  const name =
    wanted
      .toLowerCase()
      .replace(/[^a-z0-9._]+/g, "-")
      .replace(/^[^a-z0-9]+/, "")
      .slice(0, LONGEST_NAME)
      .replace(/[^a-z0-9]+$/, "") || "credential";
  return FreeName.among(taken, name);
};

interface Using<A> {
  readonly remove: (ref: CredentialRef) => Effect.Effect<unknown, Reason>;
  readonly use: (ref: CredentialRef) => Effect.Effect<A, Reason>;
}

/** Uses one that was made for this, which goes again if that does not come about. */
export const keptIfUsed = <A>(ref: CredentialRef, { remove, use }: Using<A>): Effect.Effect<A, Reason> =>
  use(ref).pipe(
    // Why it did not come about is what a person has to hear. What stays is seen in the keychain.
    Effect.tapError(() => Effect.ignore(remove(ref))),
  );

/** Makes one for something, and leaves nothing behind if that does not come about. */
export const madeFor = <A>({
  make,
  ...using
}: Using<A> & { readonly make: Effect.Effect<CredentialRef, Reason> }): Effect.Effect<A, Reason> =>
  Effect.flatMap(make, (ref) => keptIfUsed(ref, using));
