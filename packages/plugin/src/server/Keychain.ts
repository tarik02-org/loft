import type { Connection } from "@loft/domain/Connection";
import { CredentialRef } from "@loft/domain/Credential";
import type { Credential } from "@loft/domain/Credential";
import type { Environment, EnvironmentUnavailable } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { ThreadId } from "@loft/domain/Thread";
import type { Zones } from "@loft/domain/Zones";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";

import { Opening } from "../Opening.ts";

/** Something of the plugin that a person chose a credential for, such as an account. */
export interface CredentialUser {
  readonly credential: CredentialRef;
  /** What it is, for people: `GitHub account`. */
  readonly kindName: string;
  readonly name: string;
  /** The page of the settings that has it, if that is not the plugin's own. */
  readonly page?: SettingsPageId;
  /** The key of its row there. */
  readonly row: string;
  /**
   * The zones that it is for, if the server uses the credential by itself. `null` if it is used for threads: those have
   * to be in a zone of the credential.
   */
  readonly zones: Zones | null;
  /** Why it cannot use the credential now, as far as that is known. */
  readonly problem: string | null;
}

/** What a plugin has sealed in its tables, with `seal`. */
export interface PluginSealed {
  /** What they are, for people: `Secrets of bots`. */
  readonly what: string;
  /** The columns that have them, each as `<table>.<column>`. */
  readonly columns: ReadonlyArray<string>;
  /** All there are, each with the name it was sealed under. */
  readonly list: Effect.Effect<ReadonlyArray<{ readonly name: string; readonly sealed: Uint8Array }>>;
}

/** What a plugin will ask an agent, or tells it, as a person wrote it: it may speak of credentials by their names. */
export interface PluginPrompt {
  /** What it is of, for people: `Bot`. */
  readonly kindName: string;
  readonly name: string;
  readonly text: string;
  /** The project whose agents get it, if it is for one alone. */
  readonly projectId?: ProjectId;
  /** The page of the settings that has it, if that is not the plugin's own. */
  readonly page?: SettingsPageId;
  /** The key of its row there. */
  readonly row: string;
}

/** What the keychain has to know of a plugin, to show it and to say who is concerned before a credential is deleted. */
export interface KeychainUses {
  /** What else than instances uses credentials that a person chose, asked whenever a person looks at them. */
  readonly credentials?: Effect.Effect<ReadonlyArray<CredentialUser>>;
  /** What is sealed: it is counted, and so is what does not open any more. */
  readonly sealed?: PluginSealed;
  /** What agents will be asked, as people wrote it: the names of credentials are found in it. */
  readonly prompts?: Effect.Effect<ReadonlyArray<PluginPrompt>>;
}

/** Why a credential cannot be had, in words for a person. */
export class CredentialMissing extends Schema.TaggedError<CredentialMissing>()("CredentialMissing", {
  ref: CredentialRef,
  detail: Schema.String,
}) {
  override get message(): string {
    return this.detail;
  }
}

export interface LendableKey {
  readonly ref: CredentialRef;
  /** What it is for, as a person wrote it. */
  readonly description: string;
}

export interface SignInWith {
  /** A token, or the password of `username`. */
  readonly token: Redacted.Redacted;
  /** Only of a login: a name, or an email address. */
  readonly username: string | null;
  /** Which sign-in it is from, if it is from one to a service that a plugin described. */
  readonly connection: Connection | null;
}

/** What OpenSSH needs to sign in with a stored key, which it never has itself: `IdentityAgent` and `IdentityFile`. */
export interface KeyAgent {
  readonly socket: string;
  /** The public key, which says which one is meant. */
  readonly publicKey: string;
}

/**
 * Secrets, both of people and of the plugin itself. What a person signs in with, and what others may use too, is a
 * credential: the plugin keeps its name, and reads it. What belongs to a row of the plugin's own, such as what a service
 * signs its requests with, it seals and keeps in its tables: the server's key is a file beside the database, so a copy of
 * that is not enough. A plugin that does either adds what it uses.
 */
export class Keychain extends Opening<
  Keychain,
  KeychainUses,
  {
    /**
     * What to sign in with, good now: the keychain renews what runs out, so ask each time and keep nothing. Say for
     * which thread, if it is for one.
     */
    readonly read: (ref: CredentialRef, threadId?: ThreadId) => Effect.Effect<SignInWith, CredentialMissing>;
    /** Signs in with an SSH key, and signs nothing else. It is there for as long as this server is. */
    readonly agent: (ref: CredentialRef) => Effect.Effect<KeyAgent, CredentialMissing>;
    /** What kind it is, and the zones that it is in: none if only the server is to use it. */
    readonly about: (ref: CredentialRef) => Effect.Effect<Pick<Credential, "kind" | "zones">, CredentialMissing>;
    /** Whether threads of the project may have it used for them: zones keep some apart. */
    readonly isFor: (ref: CredentialRef, id: ProjectId) => Effect.Effect<boolean>;
    /**
     * The SSH keys in the zones of an environment that can be lent to programs there; nothing where none can be, as in a
     * machine that Loft made.
     */
    readonly keysFor: (environment: Environment) => Effect.Effect<ReadonlyArray<LendableKey> | undefined>;
    /**
     * Lets programs there sign in over SSH with such a key until the scope closes, for a person who has chosen it. It
     * stays with Loft: they find an agent that signs at the socket this answers with, for `IdentityAgent` of `ssh`. That
     * signs nothing else.
     */
    readonly lend: (
      ref: CredentialRef,
      environment: Environment,
    ) => Effect.Effect<string, CredentialMissing | EnvironmentUnavailable, Scope.Scope>;
    /** `name` is that of the row it is for, among all that the plugin seals: moved to another one, it does not open. */
    readonly seal: (name: string, secret: Redacted.Redacted) => Effect.Effect<Uint8Array>;
    /** None if this server's key does not open it, or it was sealed under another name. A person has to enter it again. */
    readonly open: (name: string, sealed: Uint8Array) => Effect.Effect<Option.Option<Redacted.Redacted>>;
  }
>()("@loft/plugin/server/Keychain") {}
