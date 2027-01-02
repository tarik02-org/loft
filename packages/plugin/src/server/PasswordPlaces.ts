import type { CredentialRef, StoreName } from "@loft/domain/Credential";
import type { Passkey } from "@loft/domain/Passkey";
import type { UnlockAsk } from "@loft/domain/Request";
import type { Site } from "@loft/domain/Site";
import type { Zones } from "@loft/domain/Zones";
import type * as Effect from "effect/Effect";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";

import { Opening } from "../Opening.ts";

interface Placed {
  /** The name of the place and that of the credential in it, which stays as long as that is there: `bitwarden/figma`. */
  readonly ref: CredentialRef;
  /** What it is for, which agents see too. */
  readonly description: string;
  /** The names of the folders that it is in there, or of what the place has in their stead. People find it by them. */
  readonly folders?: ReadonlyArray<string> | undefined;
  /** What the place knows it by, which no other one there ever gets. Without it, one is taken for another of its name. */
  readonly id?: string | undefined;
  /** When it got the value that it has, in milliseconds since the epoch, if the place knows. */
  readonly changedAt?: number | undefined;
}

/** What is known of a login without opening it. */
export interface PlacedLogin extends Placed {
  readonly kind: "login";
  readonly username: string;
  /** The pages that it may be filled in on. Only those that are certain: what a place means by a pattern is not. */
  readonly sites: ReadonlyArray<Site>;
  readonly hasCode: boolean;
  /** From when its passkey is, if it has one. */
  readonly passkeyAt?: number | undefined;
}

/** The same of a key of SSH. */
export interface PlacedKey extends Placed {
  readonly kind: "ssh";
  /** As in `authorized_keys`. */
  readonly publicKey: string;
}

/** The same of any other text that is kept there: a note, or a part of something else. */
export interface PlacedSecret extends Placed {
  readonly kind: "secret";
}

export type PlacedCredential = PlacedLogin | PlacedKey | PlacedSecret;

export interface OpenedLogin {
  readonly _tag: "Login";
  readonly username: string;
  /** Empty for one that has only a passkey. */
  readonly password: Redacted.Redacted;
  readonly passkey?: Passkey | undefined;
}

export interface OpenedKey {
  readonly _tag: "Ssh";
  /** In OpenSSH's format or PEM, without a passphrase. */
  readonly privateKey: Redacted.Redacted;
}

export interface OpenedSecret {
  readonly _tag: "Secret";
  readonly value: Redacted.Redacted;
}

/** What a place keeps cannot be had now, in words for a person and an agent: `Bitwarden is locked`. */
export class PlaceClosed extends Schema.TaggedError<PlaceClosed>()("PlaceClosed", {
  detail: Schema.String,
  /** Whether a person can open it, by `lock`. They are asked to then, and the agent waits. */
  isLocked: Schema.optionalKey(Schema.Boolean),
}) {
  override get message(): string {
    return this.detail;
  }
}

interface ToKeep {
  /** The name that it is to have in Loft. */
  readonly ref: CredentialRef;
  /** What people find it by there. */
  readonly title: string;
}

/** A login that is new to a place. */
export interface LoginToKeep extends ToKeep {
  readonly kind: "login";
  readonly username: string;
  /** Empty if a passkey is to come. */
  readonly password: Redacted.Redacted;
  readonly sites: ReadonlyArray<Site>;
  /** What its codes are made of: the key that the site has shown for them, or its `otpauth:` address. */
  readonly code?: Redacted.Redacted | undefined;
}

export interface KeyToKeep extends ToKeep {
  readonly kind: "ssh";
  readonly privateKey: Redacted.Redacted;
  /** As in `authorized_keys`. */
  readonly publicKey: string;
  /** As OpenSSH shows it: `SHA256:…`. */
  readonly fingerprint: string;
}

export interface SecretToKeep extends ToKeep {
  readonly kind: "secret";
  readonly value: Redacted.Redacted;
}

export type CredentialToKeep = LoginToKeep | KeyToKeep | SecretToKeep;

/** Somewhere else than in Loft's own keychain where a person has logins, keys and other secrets. */
export interface PasswordPlace {
  /** What the names of its credentials begin with: the ID of the plugin, or one that begins with it, such as `bitwarden-work`. */
  readonly name: StoreName;
  /** What people call it. */
  readonly title: string;
  /** The zones whose threads may ask for its credentials, for all of them alike. */
  readonly zones: Effect.Effect<Zones>;
  /** Also while it is closed, as far as they are known. Asked often. */
  readonly credentials: Effect.Effect<ReadonlyArray<PlacedCredential>>;
  readonly open: (ref: CredentialRef) => Effect.Effect<OpenedLogin | OpenedKey | OpenedSecret, PlaceClosed>;
  /** The code that is good now, and for how many milliseconds; nothing if the login has none. */
  readonly codeNow: (
    ref: CredentialRef,
  ) => Effect.Effect<{ readonly code: Redacted.Redacted; readonly lasts: number } | undefined, PlaceClosed>;
  /** For a place that a person opens with a password. They are asked for it where an agent needs something of it. */
  readonly lock?: {
    /** Whose it is, for how long it can be opened, and what was chosen the last time. */
    readonly about: Effect.Effect<Pick<UnlockAsk, "account" | "choices" | "usual">>;
    readonly open: (password: Redacted.Redacted, choice: string) => Effect.Effect<void, PlaceClosed>;
  };
  /** For a place that Loft may write to, as a person has said. */
  readonly writing?: {
    readonly isAllowed: Effect.Effect<boolean>;
    readonly add: (credential: CredentialToKeep) => Effect.Effect<void, PlaceClosed>;
    /** All else of it stays. The place itself keeps the password from before, which the person is told as they are asked. */
    readonly change: (ref: CredentialRef, password: Redacted.Redacted) => Effect.Effect<void, PlaceClosed>;
    /** Beside its password, or in the place of the passkey that it has. */
    readonly keepPasskey: (ref: CredentialRef, passkey: Passkey) => Effect.Effect<void, PlaceClosed>;
  };
}

/**
 * Where people have their passwords and keys. What a plugin adds here is found, asked about and used like what is in Loft's
 * own keychain, and shown among those: the plugin only says what there is and opens it. It never decides who may have it.
 */
export class PasswordPlaces extends Opening<
  PasswordPlaces,
  PasswordPlace,
  {
    /** Has the lists of people read anew: there are others, or a place was opened or closed. */
    readonly changed: Effect.Effect<void>;
    /** Has agents go on that wait for a person to open this one. */
    readonly opened: (name: StoreName) => Effect.Effect<void>;
  }
>()("@loft/plugin/server/PasswordPlaces") {}
