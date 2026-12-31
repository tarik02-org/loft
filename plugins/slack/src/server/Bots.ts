import type { SlackChat } from "@effect/chat-slack/SlackChat";
import type { ChatChanges, ChatConnection } from "@loft/plugin-chat/contract/Connections";
import type { ChatError } from "effect/chat/ChatError";
import type { ChatHandler, NotAccepted } from "effect/chat/ChatHandler";
import type { Handler } from "effect/chat/ChatInteraction";
import type * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";

import type { StoredWorkspace } from "./WorkspaceStore.ts";

/** What came from Slack, whichever way. */
export type Told =
  | { readonly _tag: "Event"; readonly envelope: Schema.Json }
  | { readonly _tag: "Press"; readonly payload: Schema.Json };

/** A bot in one workspace. */
export interface Bot extends Pick<
  ChatConnection,
  "adapter" | "who" | "aloneWith" | "readable" | "notifying" | "linkTo"
> {
  readonly atWork: NonNullable<ChatConnection["atWork"]>;
  readonly channels: NonNullable<ChatConnection["channels"]>;
  readonly forwarded: NonNullable<ChatConnection["forwarded"]>;
  readonly reacting: NonNullable<ChatConnection["reacting"]>;
  /** What of the scopes that it can go on without the app does not have, as far as Slack has said it. */
  readonly lacks: Effect.Effect<ReadonlyArray<string>>;
  readonly slack: SlackChat["Service"];
  /** Answers once it is taken for good, with what Slack wants to hear. */
  readonly take: (
    told: Told,
  ) => Effect.Effect<Schema.Json | undefined, NotAccepted, ChatHandler | ChatChanges | Handler>;
  /** Whether Slack still takes the token. */
  readonly test: Effect.Effect<void, ChatError>;
}

export type OfWorkspace = Pick<StoredWorkspace, "teamId" | "appId" | "name" | "url" | "botToken">;
