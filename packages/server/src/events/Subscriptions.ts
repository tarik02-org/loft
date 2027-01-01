import type { CallId } from "@loft/domain/CallId";
import type { NotFound, Rejected } from "@loft/domain/error";
import type { EventSource, NewSubscription, SourceName, Subscription, SubscriptionId } from "@loft/domain/Subscription";
import type * as Thread from "@loft/domain/Thread";
import type * as Project from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import type { Mark, Party } from "../history/Mark.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import type { SubscriptionChange } from "./SubscriptionStore.ts";

/**
 * Events of MCP servers, and of Loft itself, that threads want to hear of. For as long as the server runs, it listens for them, and writes
 * down what a thread is to be told. Telling is the work of `Waker`.
 */
export class Subscriptions extends Context.Service<
  Subscriptions,
  {
    /** Of all threads, with those that ended lately. The newest first. */
    readonly list: Effect.Effect<ReadonlyArray<Subscription>>;
    /** What Loft offers, and the servers that a thread may use now. */
    readonly sources: (id: Thread.ThreadId) => Effect.Effect<ReadonlyArray<EventSource>, NotFound>;
    /**
     * The source that an agent of the thread means: Loft too if it is written small, unless a server is called so that the
     * thread may use.
     */
    readonly named: (id: Thread.ThreadId, name: string) => Effect.Effect<SourceName | undefined, NotFound>;
    /** That the agent of a thread is done with its turn. The same one twice is told once. */
    readonly ended: (thread: ThreadMeta, hasFailed: boolean) => Effect.Effect<void>;
    /**
     * Returns once the server took it, or could not be asked for now: then it is tried until it can. `callId` is the
     * agent's call, and the same one gets the same subscription.
     */
    readonly subscribe: (
      id: Thread.ThreadId,
      wanted: NewSubscription,
      callId?: CallId,
      newId?: string,
      /** The token that a program asks with. */
      through?: Party,
    ) => Effect.Effect<Subscription, NotFound | Rejected>;
    /** Has it be so for all that its thread is told from then on, also of what came before. `callId` is the agent's call. */
    readonly change: (
      id: SubscriptionId,
      changed: SubscriptionChange,
      callId: CallId,
    ) => Effect.Effect<Subscription, NotFound | Rejected>;
    /** Answers how many events had come that the thread was not told of yet, and will not be. */
    readonly end: (id: SubscriptionId, by: "agent" | "person") => Effect.Effect<number, NotFound>;
    /** Whose word from outside stands behind it. */
    readonly markOf: (id: SubscriptionId) => Effect.Effect<Mark | null>;
    readonly endAll: (id: Project.ProjectId) => Effect.Effect<void>;
    /** Answers what a server sends to the webhook with this key. */
    readonly receive: (
      key: string,
    ) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest>;
  }
>()("@loft/server/events/Subscriptions") {}
