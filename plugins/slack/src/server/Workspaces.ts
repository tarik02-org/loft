import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Option from "effect/Option";
import type * as Redacted from "effect/Redacted";
import type * as Stream from "effect/Stream";

import type { Draft, SaveWorkspace, SlackProblem, Workspace, WorkspaceId } from "../Workspace.ts";
import type { StoredWorkspace } from "./WorkspaceStore.ts";

/** Of one that is heard by a webhook, until the first request comes. */
export const NOT_REACHED =
  "Slack has not come to this address yet. Have it verified in the app's settings, under Event Subscriptions.";

/** The workspaces of Slack that a bot of Loft is in. */
export class Workspaces extends Context.Service<
  Workspaces,
  {
    readonly list: Effect.Effect<ReadonlyArray<StoredWorkspace>>;
    /** All of them, now and whenever something of them has changed, also by another server. */
    readonly changes: Stream.Stream<ReadonlyArray<StoredWorkspace>>;
    readonly shown: Effect.Effect<ReadonlyArray<Workspace>>;
    /** An address that nobody has yet. It is there once a workspace is saved with it. */
    readonly draft: Effect.Effect<Draft>;
    readonly save: (wanted: SaveWorkspace) => Effect.Effect<Workspace, SlackProblem>;
    readonly remove: (id: WorkspaceId) => Effect.Effect<void>;

    /** The one whose address ends so, if it is heard there. */
    readonly at: (hookKey: string) => Effect.Effect<StoredWorkspace | undefined>;
    /** What its requests are signed with; none if the server's key does not open it. */
    readonly signingSecret: (id: WorkspaceId) => Effect.Effect<Option.Option<Redacted.Redacted>>;
    readonly sealed: Effect.Effect<ReadonlyArray<{ readonly name: string; readonly sealed: Uint8Array }>>;

    readonly heard: (id: WorkspaceId) => Effect.Effect<void>;
    readonly notHeard: (
      id: WorkspaceId,
      why: { readonly problem: string; readonly needsPerson: boolean },
    ) => Effect.Effect<void>;
    /** Why Slack does not take the bot's token, or that it does. */
    readonly setTokenProblem: (id: WorkspaceId, problem: string | null) => Effect.Effect<void>;
  }
>()("slack/Workspaces") {}
