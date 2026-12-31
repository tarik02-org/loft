import type { ThreadId } from "@loft/domain/Thread";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { Proof } from "../Proof.ts";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import type * as Schema from "effect/Schema";

// The way in from outside, for services that tell a plugin of something: `docs/plugins/outside.md`.

/**
 * HMAC-SHA256 of a time and the body, as Slack does: whoever has seen a request can send it again for some minutes only.
 * The time is in seconds since the epoch.
 */
export interface TimedSignature {
  readonly _tag: "TimedSignature";
  readonly header: string;
  /** What stands before the signature, such as `v0=`. It is written in hex. */
  readonly prefix: string;
  /** The header with the time. */
  readonly timeHeader: string;
  /** What is signed before the body. */
  readonly before: (time: string) => string;
}

/** What a request has to show. There is no way to leave it out: an address that is all of it says so. */
export type Shows =
  /** Nothing more: whoever knows the address is let in. */
  | { readonly _tag: "Address" }
  | {
      readonly _tag: "Proof";
      readonly proof: Proof | TimedSignature;
      /** None if it cannot be read any more: then nobody is let in. */
      readonly secret: Option.Option<Redacted.Redacted>;
    };

/** A request that has shown it. All of it is still a stranger's word. */
export interface HookRequest {
  /** By their names in small letters. */
  readonly headers: Readonly<Record<string, string | undefined>>;
  readonly query: Readonly<Record<string, string | undefined>>;
  /** As it came. */
  readonly body: Uint8Array;
}

/** All that a plugin can say to whoever sends requests. */
export type HookAnswer =
  /** It did something, or had done it for the same request before. */
  | { readonly _tag: "Taken"; readonly told: Schema.JsonObject }
  /** It is of no interest. Said as a success, or services such as GitHub would take the address for broken. */
  | { readonly _tag: "Ignored" }
  /** For a service that reads the answer: a success with this, or with nothing. */
  | { readonly _tag: "Said"; readonly body: Schema.Json | undefined }
  /** It could not be taken now. The service is to send it again, as those do that go by the status. */
  | { readonly _tag: "Later" }
  /** It is not in the form that it should have. */
  | { readonly _tag: "Unreadable" }
  /** There were too many: it may be sent again later. */
  | { readonly _tag: "TooMany" };

/** Requests to one address that were turned away since this was told last. */
export interface Refusals {
  /** Did not show what they had to: a secret was changed on one side only, or a stranger has the address. */
  readonly unproven: number;
  readonly tooMany: number;
  /** When the last of them came. */
  readonly at: number;
}

/** What there is at an address. */
export interface HookAddress {
  readonly shows: Shows;
  /** Answers a request that has shown it. */
  readonly receive: (request: HookRequest) => Effect.Effect<HookAnswer>;
  /** Writes down where a person looks how many were turned away. It is told now and then, and not of each. */
  readonly refused: (refusals: Refusals) => Effect.Effect<void>;
}

/** An address as the keychain has it, among all that lets somebody in. */
export interface ListedHook {
  /** One among those of the plugin, and not the key. */
  readonly id: string;
  /** What it is of, for people: `Bot`. */
  readonly kindName: string;
  readonly name: string;
  readonly shows: Shows;
  /** The page of the settings that has it, if that is not the plugin's own. */
  readonly page?: SettingsPageId;
  /** The key of its row there. */
  readonly row: string;
  readonly createdAt: number;
  /** When requests were taken lately, and the threads that came of them, the latest first. */
  readonly uses: ReadonlyArray<{ readonly at: number; readonly threadId: ThreadId | null }>;
}

/** Addresses of a plugin at `/api/hooks/<name>/<key>`, to which anybody may send a `POST`. */
export interface PluginHook {
  /** As the server's list of open routes has it for this plugin, `site/openRoutes.ts`: with any other it does not start. */
  readonly name: string;
  /** The longest body that is read, in bytes. It is never more than a mebibyte. */
  readonly longest: number;
  /**
   * What there is for a key, which is a UUID that the database has made. It is asked before anything of the request is
   * read, for anybody who sends something: so it is one question by an index, and nothing is written.
   */
  readonly find: (key: string) => Effect.Effect<HookAddress | undefined>;
  readonly list: Effect.Effect<ReadonlyArray<ListedHook>>;
}
