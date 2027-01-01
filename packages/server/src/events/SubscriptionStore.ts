import { CallId } from "@loft/domain/CallId";
import type { RowBroken, Stored } from "@loft/database/Store";
import type { McpServerName } from "@loft/domain/McpServer";
import * as Subscription from "@loft/domain/Subscription";
import { ThreadId } from "@loft/domain/Thread";
import { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as SqlError from "effect/sql/SqlError";

import { MarkColumn } from "../history/Mark.ts";
import type { Mark } from "../history/Mark.ts";

/** One as the server works with it. */
export const Kept = Schema.Struct({
  id: Subscription.SubscriptionId,
  threadId: ThreadId,
  projectId: ProjectId,
  callId: Schema.NullOr(CallId),
  server: Subscription.NewSubscription.fields.server,
  event: Schema.String,
  arguments: Subscription.NewSubscription.fields.arguments,
  note: Schema.String,
  until: Subscription.Until,
  /** Since when the server has it; none until then. */
  startedAt: Schema.NullOr(Schema.Finite),
  cursor: Schema.NullOr(Schema.String),
  hookKey: Schema.String,
  hookId: Schema.NullOr(Schema.String),
  hookUntil: Schema.NullOr(Schema.Finite),
  /** Whose word from outside stands behind it, and so behind all that it tells. */
  ceiling: MarkColumn,
});
export type Kept = typeof Kept.Type;

/** Those that all of this is so of. */
export interface Which {
  readonly server?: Subscription.SourceName;
  readonly projectId?: ProjectId;
  readonly state?: "active";
}

/** What is said anew of one, and all else stays. */
export interface SubscriptionChange {
  readonly note?: string | undefined;
  /** It ends after so many more events. */
  readonly moreEvents?: number | undefined;
  /** It ends at this time, in milliseconds since the epoch. */
  readonly at?: number | undefined;
}

/** How it is delivered, where a server sends events by itself. */
export const Hook = Schema.Struct({
  event: Schema.String,
  arguments: Subscription.NewSubscription.fields.arguments,
  /** What the server calls it; none until it took it. */
  id: Schema.NullOr(Schema.String),
  cursor: Schema.NullOr(Schema.String),
  refreshBefore: Schema.NullOr(Schema.Finite),
  sealed: Schema.Uint8Array,
});
export type Hook = typeof Hook.Type;

/** The table `subscriptions`. */
export class SubscriptionStore extends Context.Service<
  SubscriptionStore,
  {
    readonly all: Stored<{
      readonly shown: ReadonlyArray<Subscription.Subscription>;
      readonly kept: ReadonlyArray<Kept>;
    }>;
    /** As people see them, the newest first, without those that ended long ago. As all lists here without broken ones. */
    readonly recent: Stored<ReadonlyArray<Subscription.Subscription>>;
    readonly shown: (id: Subscription.SubscriptionId) => Stored<Subscription.Subscription | undefined>;
    /** As the server works with them, the oldest first. */
    readonly kept: (which: Which) => Stored<ReadonlyArray<Kept>>;
    readonly get: (id: Subscription.SubscriptionId) => Stored<Kept | undefined>;
    /** The one whose events come to an address of ours with this key. */
    /** Locks the subscriber's project until the transaction ends, if it is still there. */
    readonly lockProject: (subscription: Pick<Kept, "threadId" | "projectId">) => Stored<boolean>;
    readonly ofHook: (key: string) => Stored<Kept | undefined>;
    /** Whether its server has taken or refused it, or could not be asked; nothing if it is gone. */
    readonly isSettled: (id: Subscription.SubscriptionId) => Stored<boolean | undefined>;
    /** The one that a call of an agent made. */
    readonly madeBy: (threadId: ThreadId, callId: CallId) => Stored<Subscription.SubscriptionId | undefined>;
    /** One of the thread for the same, that is not over. */
    readonly like: (
      threadId: ThreadId,
      wanted: Subscription.NewSubscription,
    ) => Stored<Subscription.SubscriptionId | undefined>;
    /** One to Loft itself has begun with that, as nobody has to be asked for it: what was before is not told. */
    readonly add: (
      threadId: ThreadId,
      wanted: Subscription.NewSubscription,
      made: {
        readonly callId: CallId | null;
        readonly ceiling: Mark | null;
        readonly newId?: string | undefined;
      },
    ) => Stored<Subscription.SubscriptionId>;
    readonly remove: (id: Subscription.SubscriptionId) => Stored<void>;
    /** Answers whether it was there and not over. */
    readonly change: (
      id: Subscription.SubscriptionId,
      changed: SubscriptionChange & { readonly ceiling: Mark | null },
    ) => Stored<boolean>;

    /** Its server has it. Answers whether it is still active. */
    readonly setStarted: (id: Subscription.SubscriptionId) => Stored<boolean>;
    readonly isActive: (id: Subscription.SubscriptionId) => Stored<boolean>;
    readonly setCursor: (id: Subscription.SubscriptionId, cursor: string) => Stored<void>;
    /** One more event has come. Answers with nothing for one that is over. */
    readonly count: (id: Subscription.SubscriptionId) => Stored<{ readonly isLast: boolean } | undefined>;
    /** Answers whether its server ever had it, and with nothing for one that was over already. */
    readonly end: (
      id: Subscription.SubscriptionId,
      reason: Subscription.EndReason,
      detail: string | null,
    ) => Stored<{ readonly hasStarted: boolean } | undefined>;
    /** Nothing can come from the server now. */
    readonly setFailing: (server: McpServerName, failure: string) => Stored<void>;
    /** The server is there again. One that it never had is not heard of before it has: `setStarted` says so. */
    readonly setReached: (server: McpServerName) => Stored<void>;

    /** Of one that is active and has one. */
    readonly hook: (key: string) => Effect.Effect<Hook | undefined, SqlError.SqlError | RowBroken>;
    /** Only of one that is active: it may have ended a moment ago. */
    readonly putHook: (key: string, hook: Pick<Hook, "sealed" | "id" | "cursor">) => Stored<void>;
    /** It has none any more. */
    readonly dropHook: (id: Subscription.SubscriptionId) => Stored<void>;
    readonly changeHook: (key: string, change: Partial<Pick<Hook, "id" | "cursor" | "refreshBefore">>) => Stored<void>;
  }
>()("@loft/server/events/SubscriptionStore") {}
