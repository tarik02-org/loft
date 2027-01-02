import type { Passkey, PasskeyId, Session, SessionId } from "@loft/domain/Auth";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Visitor } from "../site/Site.ts";

export interface NewSession extends Visitor {
  /** Of an app; none for a browser. */
  readonly device: string | null;
  readonly hash: string;
  readonly expiresAt: Date;
}
export interface FoundSession {
  readonly id: SessionId;
  /** It was last seen more than a minute ago. */
  readonly isStale: boolean;
  readonly expiresAt: number;
}
export interface PasskeyKey {
  readonly publicKey: Uint8Array;
  /** How often it was used, as it says itself. */
  readonly counter: number;
}
export interface AddedPasskey extends PasskeyKey, Pick<Passkey, "credential" | "name" | "host"> {}

/**
 * The tables `owner_password`, `sessions`, `passkeys` and `used_challenges`: how the one person signs in. Of secrets it has hashes alone. A
 * session that is over is not there, and what cannot be read is a defect: it lets nobody in.
 */
export class OwnerStore extends Context.Service<
  OwnerStore,
  {
    /** Its hash, if there is one. */
    readonly password: Effect.Effect<string | undefined>;
    readonly setPassword: (hash: string) => Effect.Effect<void>;
    /** Sets the first one. Answers whether there was none. */
    readonly addPassword: (hash: string) => Effect.Effect<boolean>;
    /** Whether it is still this one, which nobody changes until the transaction ends. */
    readonly holdsPassword: (hash: string) => Effect.Effect<boolean>;
    /** What a person has said of it, if they have. It is here and not in the settings, which more than they can change. */
    readonly developerMode: Effect.Effect<boolean | undefined>;
    /** Only once there is a password. */
    readonly setDeveloperMode: (isOn: boolean) => Effect.Effect<void>;

    /** Deletes those that are over, too. */
    readonly addSession: (session: NewSession) => Effect.Effect<void>;
    /** The one that was used last goes first. */
    readonly sessions: Effect.Effect<ReadonlyArray<Omit<Session, "current">>>;
    /** By the secret of a browser or of an app: that of one is nothing to the other. */
    readonly session: (hash: string, of: "App" | "Browser") => Effect.Effect<FoundSession | undefined>;
    readonly hasSession: (id: SessionId) => Effect.Effect<boolean>;
    /** Whether somebody is signed in from there. */
    readonly isSignedInAt: (address: string) => Effect.Effect<boolean>;
    readonly seeSession: (id: SessionId, visitor: Visitor) => Effect.Effect<void>;
    readonly endSession: (id: SessionId) => Effect.Effect<void>;
    /** All, or all but one. */
    readonly endSessions: (but?: SessionId) => Effect.Effect<void>;

    /** The oldest first. */
    readonly passkeys: Effect.Effect<ReadonlyArray<Passkey>>;
    readonly addPasskey: (passkey: AddedPasskey) => Effect.Effect<void>;
    readonly removePasskey: (id: PasskeyId) => Effect.Effect<void>;
    readonly passkey: (credential: string, host: string) => Effect.Effect<PasskeyKey | undefined>;
    /** Counts on, and answers whether that is further than it was. Those that never count stay at zero. */
    readonly countPasskey: (credential: string, counter: number) => Effect.Effect<boolean>;
    /** Remembers that a passkey has answered this one, by its hash. Answers whether none had, also where two do at once. */
    readonly useChallenge: (hash: string, expiresAt: number) => Effect.Effect<boolean>;
  }
>()("@loft/server/auth/OwnerStore") {}
