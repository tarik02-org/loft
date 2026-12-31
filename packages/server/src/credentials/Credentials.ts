import { CredentialRef } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { ProjectId } from "@loft/domain/Project";
import type { ThreadId } from "@loft/domain/Thread";
import type { Passkey } from "@loft/domain/Passkey";
import type { Site } from "@loft/domain/Site";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import type { Whose } from "./CredentialStore.ts";
import type { OneTimeCode } from "./oneTimeCode.ts";
import type { CredentialValue, OAuthValue } from "./value.ts";

/** What is kept cannot be had now, such as a value that does not open. */
export class StoreUnavailable extends Schema.TaggedError<StoreUnavailable>()("StoreUnavailable", {
  detail: Schema.String,
}) {
  override get message(): string {
    return `The keychain is unavailable: ${this.detail}`;
  }
}

/** There is no token that is good now, in words for a person. */
export class NoToken extends Schema.TaggedError<NoToken>()("NoToken", {
  ref: CredentialRef,
  reason: Schema.Literals([
    /** Only a person can get another one. */
    "SignIn",
    /** The service did not give another one now, and may later. */
    "NotRenewed",
  ]),
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

/** What the keychain knows of one. */
export interface KeptCredential extends Credential {
  /** The request that made it, by the ID that the app gave it. */
  readonly madeAs?: string | null;
  /** In milliseconds since the epoch. */
  readonly createdAt: number;
  /** The same of the time when it got another value by hand; none if it has its first. */
  readonly changedAt: number | null;
  /** Why the last renewal came to nothing. */
  readonly notRenewed: string | null;
  /** The one thread that it is for, if it is for no other. */
  readonly threadId: ThreadId | null;
  /** Of a login whose password was changed: until when the one before is kept, in milliseconds since the epoch. */
  readonly previousUntil?: number;
}

/** Of a login, beside its value. What is left out stays as it is. */
export interface LoginKept {
  /** Another user name, with the password that it has. For one that is there, without a new value. */
  readonly username?: string | undefined;
  readonly sites?: ReadonlyArray<Site> | undefined;
  /** What its codes are made of, once it was looked at. `null` takes them away. */
  readonly code?: Redacted.Redacted | null | undefined;
  readonly passkey?: Passkey | null | undefined;
}

/** What is said of one that is kept. Its kind is that of its value. */
export interface SaidCredential extends Pick<Credential, "ref" | "description" | "zones"> {
  readonly login?: LoginKept | undefined;
  /** By a request with this ID, which the app gave it: that made it, or gave it the value that it has. */
  readonly madeAs?: string | undefined;
}

/** Where one is moved to, with the name that it has there. */
export interface NewHome {
  readonly to: CredentialRef;
  readonly projectId: ProjectId | null;
  /** None for one of a project. */
  readonly zones: Zones;
  /** Without one it keeps its own. */
  readonly description?: string | undefined;
}

/** One that is made. */
export interface NewCredential extends SaidCredential {
  /** Only for this one, and gone with it. */
  readonly threadId?: ThreadId | undefined;
  /** Only for this one and those inside it, by a name of `refInProject`. */
  readonly projectId?: ProjectId | undefined;
}

/**
 * What Loft keeps for people, in its database. It hands out values to the server's own code only: whoever reads one for
 * an agent asks `Access` first, and gives the agent the value only for `credential.reveal`.
 */
export class Credentials extends Context.Service<
  Credentials,
  {
    readonly list: Effect.Effect<ReadonlyArray<KeptCredential>>;
    /** The one that a request with this ID made, or gave its value. */
    readonly madeAs: (newId: string) => Effect.Effect<CredentialRef | undefined>;
    /** As it is kept: a token may have run out. */
    readonly read: (ref: CredentialRef) => Effect.Effect<CredentialValue, NotFound | StoreUnavailable>;
    /**
     * To make use of now. The token of a service is renewed first if it ends soon. One that a person wrote, or of an MCP
     * server, is given as it is: nobody here can renew it.
     */
    readonly current: (ref: CredentialRef) => Effect.Effect<CredentialValue, NotFound | StoreUnavailable | NoToken>;
    /** The code of a login that is good now; nothing if it has none. */
    readonly codeNow: (ref: CredentialRef) => Effect.Effect<OneTimeCode | undefined, StoreUnavailable>;
    /** What signs in in the place of the password of a login; nothing if it has none. */
    readonly passkey: (ref: CredentialRef) => Effect.Effect<Passkey | undefined, StoreUnavailable>;
    readonly savePasskey: (ref: CredentialRef, passkey: Passkey) => Effect.Effect<void>;
    /** The password that a login had before the last change; nothing if it had none, or that is over. */
    readonly previous: (ref: CredentialRef) => Effect.Effect<Redacted.Redacted | undefined, StoreUnavailable>;
    /** Deletes those that are over. */
    readonly forgetPrevious: Effect.Effect<void>;
    /** Refused if there is one of this name: nobody could get back what that had. */
    readonly create: (credential: NewCredential, value: CredentialValue) => Effect.Effect<void, NotFound | Rejected>;
    /**
     * Writes over the one at `before`. Without that, or if it is gone, it makes one under the first name of `name`,
     * `name-2`, `name-3` and so on that is free. Answers with where it is. It fails for a zone that is not there.
     */
    readonly put: (
      before: CredentialRef | null,
      credential: NewCredential,
      value: CredentialValue,
    ) => Effect.Effect<CredentialRef, NotFound>;
    /** Changes one that is there. Without a value, the one it has stays. */
    readonly write: (credential: SaidCredential, value: CredentialValue | undefined) => Effect.Effect<void, NotFound>;
    /** Has it be only for a thread or a project, and gone with that, or for all that its zones have, and stay. */
    readonly keepFor: (ref: CredentialRef, whose: Whose) => Effect.Effect<void>;
    /** Gives it another name, and has it be for others: a project, or zones. All that is known of it goes along. */
    readonly move: (ref: CredentialRef, home: NewHome) => Effect.Effect<void, NotFound | Rejected | StoreUnavailable>;
    /**
     * Gets a new token for the `stale` one with `renew`, and keeps it. Those who ask at once get the same: `renew` runs
     * once, and not at all if the token there is another by now. So a refresh token that counts once is used once. It
     * goes on when whoever asked does not wait any more, as a token that nobody stored is lost.
     */
    readonly renew: <E, R>(
      ref: CredentialRef,
      stale: OAuthValue,
      renew: (current: OAuthValue) => Effect.Effect<OAuthValue, E, R>,
    ) => Effect.Effect<OAuthValue, E | NotFound | StoreUnavailable, R>;
    /** Keeps for people why `renew` came to nothing, until there is another token. */
    readonly noteNotRenewed: (ref: CredentialRef, why: string) => Effect.Effect<void>;
    readonly remove: (ref: CredentialRef) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/Credentials") {}
