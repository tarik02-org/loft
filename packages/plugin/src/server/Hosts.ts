import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Opening } from "../Opening.ts";

/** Hosts that lead to this Loft and are the plugin's. */
export interface HostsBelow {
  /** Such as `pages.example.com`: all that is below it, and not itself. */
  readonly domain: string;
  /**
   * Answers whatever is asked of one of them, WebSockets too. Nothing else of Loft sees such a request, and nobody has
   * looked who sends it. It is interrupted once the plugin stops.
   */
  readonly answer: Effect.Effect<
    HttpServerResponse.HttpServerResponse,
    never,
    HttpServerRequest.HttpServerRequest | Scope.Scope
  >;
}

/** Takes requests for hosts below a domain. Loft's own host is never among them, wherever it is. */
export class Hosts extends Opening<
  Hosts,
  HostsBelow,
  {
    /** Where people open Loft itself. */
    readonly home: string;
    /** Where they open another host that leads here, by the same scheme and port. */
    readonly originOf: (host: string) => string;
  }
>()("@loft/plugin/server/Hosts") {}
