import type * as Effect from "effect/Effect";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { JsonObject } from "./McpContent.ts";
import type { McpEvent } from "./McpEvents.ts";

export interface McpServedTool {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: object;
  /** Whether it only looks. */
  readonly isReadOnly: boolean;
  /** What went wrong is an answer too: the model on the other side reads it. */
  readonly run: (input: JsonObject) => Effect.Effect<{ readonly text: string; readonly isError: boolean }>;
}

/** What happened after a cursor. */
export interface McpHappened {
  readonly events: ReadonlyArray<Omit<McpEvent, "name">>;
  /** To go on from, also after a restart of the server. */
  readonly cursor: string;
  readonly hasMore: boolean;
}

export interface McpServedEvent<Who> {
  readonly name: string;
  readonly description: string;
  readonly inputSchema: object;
  /** Why this one cannot subscribe with these arguments; nothing if they can. */
  readonly refusal: (who: Who, input: JsonObject) => Effect.Effect<string | undefined>;
  /**
   * Says that something may have happened that is after the last cursor: once at first, as nobody knows what was before,
   * and then whenever it is told so.
   */
  readonly stirs: (who: Who, input: JsonObject) => Stream.Stream<void>;
  /** Without a cursor it says only where now is. */
  readonly since: (who: Who, input: JsonObject, cursor: string | null, most: number) => Effect.Effect<McpHappened>;
}

export interface McpServed<Who> {
  readonly name: string;
  readonly version: string;
  /** Tells apart those who ask: each may have so many subscriptions. */
  readonly idOf: (who: Who) => string;
  /** What there is for this one, asked with each request. */
  readonly offer: (who: Who) => Effect.Effect<{
    readonly instructions: string;
    readonly tools: ReadonlyArray<McpServedTool>;
    readonly hasEvents: boolean;
  }>;
  readonly events: ReadonlyArray<McpServedEvent<Who>>;
}

/** Answers one request of a client. Whose it is has to be known by then. */
export type McpServing<Who> = (
  who: Who,
) => Effect.Effect<HttpServerResponse.HttpServerResponse, never, HttpServerRequest.HttpServerRequest | Scope.Scope>;
