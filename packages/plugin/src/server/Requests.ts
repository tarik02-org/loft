import type { PluginId } from "@loft/domain/Plugin";
import * as UrlPath from "@loft/utils/UrlPath";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Opening } from "../Opening.ts";

/** Where a plugin answers requests, without a slash at its end. The app's half asks there too. */
export const requestsOf = (id: PluginId): string => UrlPath.make`/api/plugins/${id}/at`;

/**
 * Answers whatever a person who is signed in asks below that, by any method. It is interrupted once the plugin stops, and
 * as the person signs out.
 */
export type AnsweredRequests = Effect.Effect<
  HttpServerResponse.HttpServerResponse,
  never,
  HttpServerRequest.HttpServerRequest | HttpServerRequest.ParsedSearchParams | Scope.Scope
>;

/** For what is no `Rpcs`, as it is large or its bytes come one after another: files that somebody saves or uploads. */
export class Requests extends Opening<Requests, AnsweredRequests>()("@loft/plugin/server/Requests") {}
