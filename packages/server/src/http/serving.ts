import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import type * as HttpServerResponse from "effect/http/HttpServerResponse";

import { Plugins } from "../plugins/Plugins.ts";
import { Site } from "../site/Site.ts";
import { ApiLive } from "./Api.ts";

/**
 * Hands requests for hosts of plugins to them, before there is a route. Loft's own host comes first, so whatever domain
 * a plugin takes, nobody is locked out.
 */
const parted = <E, R>(loft: Effect.Effect<HttpServerResponse.HttpServerResponse, E, R>) =>
  Effect.gen(function* () {
    const { headers } = yield* HttpServerRequest.HttpServerRequest;
    if ((yield* Site).originOf(headers) !== undefined) {
      return yield* loft;
    }
    const host = URL.parse(`http://${headers["host"] ?? ""}`)?.hostname;
    const answer = host === undefined ? undefined : (yield* Plugins).ofHost(host);
    return yield* answer === undefined ? loft : Effect.interruptible(answer);
  });

/** All that this server answers. */
export const served = (api: typeof ApiLive = ApiLive, options: { readonly disableListenLog?: boolean } = {}) =>
  HttpRouter.serve(api, { ...options, disableLogger: true, middleware: parted });
