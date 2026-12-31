import type * as Domain from "@loft/domain/Auth";
import type { Rejected } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";

import type { Party } from "../history/Mark.ts";
import type { Visitor } from "../site/Site.ts";

/** Who a request is from. There is one person, so this tells only how they signed in. */
export type Identity =
  | { readonly _tag: "Session"; readonly id: Domain.SessionId; readonly until: number }
  | {
      readonly _tag: "Token";
      readonly id: Domain.TokenId;
      readonly name: string;
      /** Otherwise it may do all that a session may. How far it goes may change meanwhile, and is looked up each time. */
      readonly isLimited: boolean;
      /** A person has turned it off: it is refused, and keeps all that it has. */
      readonly isOff: boolean;
      /** The only address that it is good at, for one that a program got by OAuth. */
      readonly resource: string | null;
      /** When the secret is over that it came with, in milliseconds since the epoch, which may be before the access is. */
      readonly until: number | null;
    };

/** An access that reaches only some of Loft, and may do only some things there. */
export interface Outsider {
  readonly id: Domain.TokenId;
  readonly name: string;
}
export const outsiderOf = (identity: Identity | undefined): Outsider | undefined =>
  identity?._tag === "Token" && identity.isLimited ? { id: identity.id, name: identity.name } : undefined;

/** Whoever is no person at the app, for all that they may do. */
export const partyOf = (identity: Identity | undefined): Party | undefined =>
  identity?._tag === "Token" ? { id: identity.id, name: identity.name } : undefined;

/** Of the request being answered; none on an open route that is asked without credentials. */
export class Caller extends Context.Service<Caller, { readonly identity: Identity | undefined }>()(
  "@loft/server/auth/Caller",
) {}

/** Where a secret comes from: a session's from the cookie of a browser or the header of an app. */
export type SecretOf = "App" | "Browser" | "Token";

/** A new session, as its cookie or the app has it. */
export interface Issued {
  readonly secret: Redacted.Redacted;
  readonly expiresAt: Date;
}

/** How the one person signs in, and what of that is still good. */
export class Auth extends Context.Service<
  Auth,
  {
    /** Whether it is the person's own computer that Loft runs on, for them alone. */
    readonly isOwnComputer: boolean;
    /** Whether there is a password, and a passkey for this host. */
    readonly status: (host: string) => Effect.Effect<{ readonly password: boolean; readonly passkeys: boolean }>;
    /** Whose secret this is; nobody's if it is unknown, has expired or was revoked. */
    readonly identify: (from: SecretOf, secret: string, visitor: Visitor) => Effect.Effect<Identity | undefined>;
    /** Returns when it is not good any more, and why, for what goes on longer than a request. */
    readonly ended: (identity: Identity) => Effect.Effect<"Gone" | "Off">;

    /** Looks again whether all are good for whom something goes on: another server may have ended one. */
    readonly look: Effect.Effect<void>;

    /** Sets the password with the secret of a setup link, and ends all sessions there were. */
    readonly setUp: (input: Domain.SetUp, visitor: Visitor) => Effect.Effect<Issued, Domain.SignInRefused>;
    /** With a device, for the app there. */
    readonly signIn: (
      input: Domain.SignIn & Partial<Domain.SignInApp>,
      visitor: Visitor,
    ) => Effect.Effect<Issued, Domain.SignInRefused | Domain.TooManyAttempts>;
    /** By a secret that somebody has made who can write in the data folder. Only on the person's own computer. */
    readonly signInHere: (input: Domain.SignInHere, visitor: Visitor) => Effect.Effect<Issued, Domain.SignInRefused>;
    readonly signInWithPasskey: (
      answer: Domain.PasskeyAnswer,
      origin: string,
      visitor: Visitor,
    ) => Effect.Effect<Issued, Domain.SignInRefused>;
    /** Refuses whoever cannot say the password now, or give a passkey. */
    readonly prove: (
      proof: Domain.Proof,
      origin: string,
      visitor: Visitor,
    ) => Effect.Effect<void, Domain.SignInRefused | Domain.TooManyAttempts>;
    /** The first one. */
    readonly setPassword: (input: Domain.SetPassword) => Effect.Effect<void, Domain.SignInRefused>;
    /** Ends all sessions but this one. */
    readonly changePassword: (
      input: Domain.ChangePassword,
      current: Domain.SessionId,
      visitor: Visitor,
    ) => Effect.Effect<void, Domain.SignInRefused | Domain.TooManyAttempts>;

    /** The one that was used last goes first. */
    readonly sessions: Effect.Effect<ReadonlyArray<Omit<Domain.Session, "current">>>;
    readonly endSession: (id: Domain.SessionId) => Effect.Effect<void>;
    readonly endOtherSessions: (current: Domain.SessionId) => Effect.Effect<void>;

    /** Something new for an authenticator to sign. */
    readonly challenge: Effect.Effect<string>;
    readonly passkeys: Effect.Effect<ReadonlyArray<Domain.Passkey>>;
    readonly addPasskey: (input: Domain.NewPasskey, origin: string) => Effect.Effect<void, Domain.SignInRefused>;
    readonly removePasskey: (id: Domain.PasskeyId) => Effect.Effect<void>;

    readonly tokens: Effect.Effect<ReadonlyArray<Domain.ApiToken>>;
    readonly createToken: (input: Domain.CreateToken) => Effect.Effect<Domain.CreatedToken, Rejected>;
    /** Of one that has limits, however it was made. */
    readonly changeLimits: (id: Domain.TokenId, limits: Domain.Limits) => Effect.Effect<void, Rejected>;
    readonly removeToken: (id: Domain.TokenId) => Effect.Effect<void>;
  }
>()("@loft/server/auth/Auth") {}
