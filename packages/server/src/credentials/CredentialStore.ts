import { Credential } from "@loft/domain/Credential";
import type { CredentialKind, CredentialRef } from "@loft/domain/Credential";
import type { NotFound } from "@loft/domain/error";
import type { Site } from "@loft/domain/Site";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** How long the password is kept that a login had before the last change. */
export const PREVIOUS_LASTS = Duration.days(30);

/** What there is to list of one. Its sites are as they are kept: some may be of a later version. */
export const ListedCredential = Schema.Struct({
  ...Credential.fields,
  createdAt: Schema.Finite,
  /** When it got another value by hand; none if it has its first. */
  changedAt: Schema.NullOr(Schema.Finite),
  notRenewed: Schema.NullOr(Schema.String),
  madeAs: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(ThreadId),
  projectId: Schema.NullOr(ProjectId),
  sites: Schema.Array(Schema.Unknown),
  hasCode: Schema.Boolean,
  /** From when the password from before is, for as long as that is kept. */
  previousAt: Schema.NullOr(Schema.Finite),
  passkeyAt: Schema.NullOr(Schema.Finite),
});
export type ListedCredential = typeof ListedCredential.Type;

export interface SealedValue {
  readonly kind: CredentialKind;
  readonly sealed: Uint8Array;
}
export interface AddedCredential extends SealedValue {
  readonly ref: CredentialRef;
  readonly description: string;
  readonly zones: Zones;
  readonly threadId: ThreadId | null;
  /** One that is there, or it is a defect. */
  readonly projectId?: ProjectId | null;
  readonly madeAs: string | null;
}
export interface ChangedCredential extends Pick<AddedCredential, "ref" | "description" | "zones"> {
  /** Another value, which ends a renewal and what came of the last one. `madeAs` stays as it was with `null`. */
  readonly value?: SealedValue & Pick<AddedCredential, "madeAs">;
}

/** What a login has beside its value, all of it sealed. */
export interface SealedLogin {
  readonly code: Uint8Array | null;
  readonly passkey: Uint8Array | null;
  /** The password from before, for as long as that is kept. */
  readonly previous: Uint8Array | null;
}
/** What is left out stays as it is. */
export interface ChangedLogin {
  readonly sites?: ReadonlyArray<Site>;
  readonly code?: Uint8Array | null;
  readonly passkey?: { readonly sealed: Uint8Array; readonly createdAt: number } | null;
}

/** A thread or a project that has it alone, or none for all that its zones have. */
export interface Whose {
  readonly threadId?: ThreadId | undefined;
  readonly projectId?: ProjectId | undefined;
}

/** Another name for one, and whose it is under that. All that is sealed is sealed anew, as it is bound to the name. */
export interface MovedCredential {
  readonly to: CredentialRef;
  readonly projectId: ProjectId | null;
  readonly sealed: Uint8Array;
  readonly login: SealedLogin | undefined;
}

/** The tables `credentials`, `logins` and `credential_zones`. It seals nothing, opens nothing and decides nothing. */
export class CredentialStore extends Context.Service<
  CredentialStore,
  {
    /** By their names, without those that only a later version knows, and those of deleted projects. */
    readonly list: Effect.Effect<ReadonlyArray<ListedCredential>>;
    readonly get: (ref: CredentialRef) => Effect.Effect<SealedValue | undefined>;
    /** The same, which nobody changes until the transaction ends. */
    readonly held: (ref: CredentialRef) => Effect.Effect<SealedValue | undefined>;
    /** Writes nothing if there is one of this name, and answers whether it did. A zone that is not there is said. */
    readonly add: (credential: AddedCredential) => Effect.Effect<boolean, NotFound>;
    /** Answers whether it is there. */
    readonly change: (credential: ChangedCredential) => Effect.Effect<boolean, NotFound>;
    readonly login: (ref: CredentialRef) => Effect.Effect<SealedLogin | undefined>;
    /** Of one that is there. */
    readonly keepLogin: (ref: CredentialRef, login: ChangedLogin) => Effect.Effect<void>;
    readonly keepPrevious: (ref: CredentialRef, sealed: Uint8Array) => Effect.Effect<void>;
    /** Deletes the passwords from before whose time is over. */
    readonly forgetPrevious: Effect.Effect<void>;
    /**
     * Lets one server at a time renew the token, of all that share the database. Answers with what `release` takes, or
     * with nothing while another one does it. A server that stops in the middle loses its turn after a while.
     */
    readonly claim: (ref: CredentialRef) => Effect.Effect<string | undefined>;
    readonly release: (ref: CredentialRef, claim: string) => Effect.Effect<void>;
    /** Writes a new token. That ends the turn to renew it, and what is said of the last time. */
    readonly replace: (ref: CredentialRef, sealed: Uint8Array) => Effect.Effect<void>;
    readonly noteNotRenewed: (ref: CredentialRef, why: string) => Effect.Effect<void>;
    /** Whose alone it is from now on; nobody's with `null`. */
    readonly keepFor: (ref: CredentialRef, whose: Whose) => Effect.Effect<void>;
    /**
     * Has one be under another name with all that it has, whose it was made included. In no zone and for no thread, until
     * somebody says otherwise. Writes nothing if that name is taken, and answers whether it did.
     */
    readonly move: (ref: CredentialRef, moved: MovedCredential) => Effect.Effect<boolean>;
    /** With all that it has. */
    readonly remove: (ref: CredentialRef) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/CredentialStore") {}
