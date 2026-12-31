import { PluginId } from "@loft/domain/Plugin";
import * as Effect from "effect/Effect";
import * as HttpMiddleware from "effect/http/HttpMiddleware";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { tagged } from "../http/tagged.ts";
import { Plugins } from "./Plugins.ts";

const decodePlugin = HttpRouter.schemaPathParams(Schema.Struct({ plugin: PluginId }));

const answered = Effect.gen(function* () {
  const { plugin } = yield* decodePlugin;
  const served = yield* (yield* Plugins).answering(plugin);
  return served === undefined
    ? HttpServerResponse.empty({ status: 404 })
    : yield* Effect.annotateLogs(served.post, { plugin });
}).pipe(Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.empty({ status: 400 }))));

const decodeOf = HttpServerRequest.schemaSearchParams(Schema.Struct({ of: Schema.String }));

/** For a page that is open while the plugins that did not come with Loft become others. */
const styles = HttpRouter.add(
  "GET",
  "/api/plugins/styles.css",
  Effect.gen(function* () {
    const { of } = yield* decodeOf;
    const css = yield* (yield* Plugins).stylesOf(of.split(","));
    // The next version of Loft has other classes itself, so browsers ask each time.
    return yield* tagged(css, "text/css; charset=utf-8", { "cache-control": "private, no-cache" });
  }).pipe(
    Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.empty({ status: 400 }))),
    HttpMiddleware.compression(),
  ),
);

/** What scripts ask of a plugin, as they do of Loft itself. Its half in the app has a part of the app's own WebSocket. */
export const pluginRoutes = Layer.mergeAll(
  styles,
  HttpRouter.add("POST", "/api/plugins/:plugin/rpc", answered),
  HttpRouter.add(
    "*",
    "/api/plugins/:plugin/at/*",
    Effect.gen(function* () {
      const { plugin } = yield* decodePlugin;
      const answer = yield* (yield* Plugins).requested(plugin);
      return answer === undefined
        ? HttpServerResponse.empty({ status: 404 })
        : yield* Effect.annotateLogs(answer, { plugin });
    }).pipe(Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.empty({ status: 400 })))),
  ),
  HttpRouter.add(
    "POST",
    "/api/hooks/:name/:key",
    Effect.gen(function* () {
      const { name = "", key = "" } = yield* HttpRouter.params;
      return yield* (yield* Plugins).hooks.answer(name, key);
    }),
    { redactedParams: ["key"] },
  ),
);
