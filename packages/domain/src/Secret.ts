import * as Schema from "effect/Schema";

import type { OAuthAppId } from "./Connection.ts";
import { CredentialKind, CredentialRef } from "./Credential.ts";
import { SettingsPlace } from "./SettingsPlace.ts";
import { ProjectId } from "./ProjectId.ts";
import { Site } from "./Site.ts";
import { ThreadId } from "./Thread.ts";
import { Zones } from "./Zones.ts";

// What people are told of all that is secret here: what it is for, what uses it and what is wrong with it. No value is
// in any of this, and no part of one.

/** A credential's own name, or the kind of something else with what it is of: `headers:gateway`. */
export const SecretId = Schema.NonEmptyString.pipe(Schema.brand("SecretId"));
export type SecretId = typeof SecretId.Type;

export const SecretKind = Schema.Literals([
  ...CredentialKind.literals,
  /** What is sent to a provider of models beside its key. */
  "headers",
  /** What proves who sends a request here, and the address it goes to. */
  "webhook",
  /** An app: who Loft is at a service. */
  "oauthClient",
  /** What scripts sign in to Loft with. */
  "apiToken",
  /** What a person signs in to Loft with. */
  "password",
  /** In the environment that the server was started with. */
  "variable",
]);
export type SecretKind = typeof SecretKind.Type;

/** The ID of what is no credential. */
export const secretId = (kind: Exclude<SecretKind, CredentialKind>, of: string): SecretId =>
  SecretId.make(`${kind}:${of}`);

export const oauthAppSecretId = (id: OAuthAppId): SecretId => secretId("oauthClient", id);

/** Something that was set up with a secret, or speaks of it. */
export const SecretUser = Schema.Struct({
  /** What it is, for people: `Environment`. */
  kind: Schema.String,
  name: Schema.String,
  place: SettingsPlace,
  /** Whether it stops working without the secret. A rule only speaks of it. */
  needsIt: Schema.Boolean,
  /** Whether the secret cannot be deleted before this has another one, or is gone. */
  holdsIt: Schema.Boolean,
  /** Why it cannot use the secret now. */
  problem: Schema.NullOr(Schema.String),
});
export type SecretUser = typeof SecretUser.Type;

/** What a secret was used by. */
export const UsedBy = Schema.Literals([
  /** A command of an agent had it. */
  "command",
  /** It signed commits or tags of agents. */
  "commits",
  /** The person had the value shown, or copied it. */
  "copied",
  /** Loft filled it in on a page. */
  "page",
  /** An agent read the value. */
  "reveal",
  /** An agent had it copied to another place, or be the password of another login. */
  "copiedTo",
  /** For a connection of the server to an environment, whether that came about or not. */
  "environment",
  "mcpServer",
  /** A model was asked. */
  "provider",
  "plugin",
  /** The server read a repository of skills. */
  "skills",
  /** The server wrote or read what it stores in a bucket: files, and archives of environments. */
  "archives",
  /** The server looked for a newer version of Loft. */
  "updates",
  /** The server signed in to a service, or renewed that. */
  "signIn",
  /** Something outside asked Loft with it. */
  "request",
  /** From before this was written down. */
  "unknown",
]);
export type UsedBy = typeof UsedBy.Type;

/** Where the person took a value out, if that was on a card in a thread, and not in the keychain. */
export const ON_CARD = "card";

/** Uses by the same, for the same thread and at the same place, with less than an hour between them. */
export const SecretUse = Schema.Struct({
  by: UsedBy,
  /** The name that the environment, the server or the plugin had then; empty where there is none. */
  at: Schema.String,
  /** None if it was for no thread, or that is gone. */
  threadId: Schema.NullOr(ThreadId),
  first: Schema.Finite,
  /** To the minute. */
  last: Schema.Finite,
  count: Schema.Int,
});
export type SecretUse = typeof SecretUse.Type;

export const TroubleKind = Schema.Literals([
  /** It does not open with the server's key, or its store does not answer. */
  "unreadable",
  /** It ran out, or was taken back, and only a person can get another one. */
  "over",
  /** Something that uses it was not let in with it. */
  "refused",
  /** It was not renewed the last time. */
  "notRenewed",
  /** It runs out soon, and nobody renews it. */
  "ending",
  "sameValue",
  "noZone",
  /** It is in zones where nothing uses it. */
  "moreZones",
  "unused",
  "idle",
]);
export type TroubleKind = typeof TroubleKind.Type;

const BROKEN: ReadonlySet<TroubleKind> = new Set(["unreadable", "over", "refused", "notRenewed"]);

export const Trouble = Schema.Struct({
  kind: TroubleKind,
  /** In words for a person. */
  text: Schema.String,
});
export type Trouble = typeof Trouble.Type;

/** Whether something does not work now. The others are only worth a look. */
export const isBroken = ({ kind }: Pick<Trouble, "kind">): boolean => BROKEN.has(kind);

export const Secret = Schema.Struct({
  id: SecretId,
  kind: SecretKind,
  name: Schema.String,
  description: Schema.String,
  /** Of a credential, which is changed in the keychain itself. */
  ref: Schema.NullOr(CredentialRef),
  /** Who keeps it, if that is not Loft: the name of the place, for people. */
  keptIn: Schema.optionalKey(Schema.String),
  /** The folders that it is in there, by their names. */
  folders: Schema.optionalKey(Schema.Array(Schema.String)),
  /** Where it is changed; none for a credential of Loft's own, and for what is not in the settings at all. */
  place: Schema.NullOr(SettingsPlace),
  /** The zones whose threads may ask for it; none where zones have no say. */
  zones: Schema.NullOr(Zones),
  createdAt: Schema.NullOr(Schema.Finite),
  expiresAt: Schema.NullOr(Schema.Finite),
  /** Whether Loft gets another one by itself before it runs out. */
  isRenewed: Schema.Boolean,
  users: Schema.Array(SecretUser),
  /** Conversations that it was given to with a message. */
  givenTo: Schema.optionalKey(Schema.Array(ThreadId)),
  /** Whether it is only for that one, and gone with it. */
  isOfThread: Schema.optionalKey(Schema.Literal(true)),
  /** The project that it belongs to. Only that and those inside have it. */
  projectId: Schema.optionalKey(ProjectId),
  /** The latest first, and not all; none where nobody writes it down. */
  uses: Schema.NullOr(Schema.Array(SecretUse)),
  /** Of a login. The user name is none while it does not open. */
  login: Schema.optionalKey(
    Schema.Struct({
      username: Schema.NullOr(Schema.String),
      sites: Schema.Array(Site),
      hasCode: Schema.Boolean,
      passkeyAt: Schema.optionalKey(Schema.Finite),
      /** Set for one that signs in by its passkey alone. */
      hasNoPassword: Schema.optionalKey(Schema.Literal(true)),
      /** Until when the password from before the last change is kept, if there is one. */
      previousUntil: Schema.optionalKey(Schema.Finite),
    }),
  ),
  /** What is broken goes first. */
  troubles: Schema.Array(Trouble),
});
export type Secret = typeof Secret.Type;

export const SecretList = Schema.Struct({
  secrets: Schema.Array(Secret),
});
export type SecretList = typeof SecretList.Type;

/** The key that all the others are sealed with, which is a file beside the database. */
export const ServerKey = Schema.Struct({
  path: Schema.String,
  /** What the file has now, beside what the server read as it started. */
  file: Schema.Literals(["same", "missing", "another"]),
  /** When the file was written, if it is there. */
  writtenAt: Schema.NullOr(Schema.Finite),
  /** Whether Loft answers HTTPS with a key of its own, which is among them. */
  answersTls: Schema.Boolean,
  /** The hash of that key, where a command for another computer has to name it. */
  pin: Schema.NullOr(Schema.String),
  /** All that is sealed with it, by what it is. */
  seals: Schema.Array(
    Schema.Struct({
      what: Schema.String,
      count: Schema.Int,
      /** How many of them it does not open: they were sealed with another key. */
      closed: Schema.Int,
    }),
  ),
});
export type ServerKey = typeof ServerKey.Type;

/** Only a person who is signed in is told of secrets, or turns accesses off and on. */
export class SessionNeeded extends Schema.TaggedError<SessionNeeded>()("SessionNeeded", {}) {
  override get message(): string {
    return "This is for a person who is signed in, and not for an API token";
  }
}
