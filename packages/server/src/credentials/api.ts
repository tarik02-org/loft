import { CookieApi } from "@loft/domain/CookieApi";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";

import { McpSignIns } from "../mcp/McpSignIns.ts";
import { Site } from "../site/Site.ts";
import { Connections } from "./Connections.ts";
import { addressNow } from "../site/originNow.ts";
import { finishAtService } from "./routes.ts";
import { knownBrowser, rememberBrowser } from "./signInBrowser.ts";

/** Starts signing in on a page of somebody else. */
export const signInsApi = HttpApiBuilder.group(CookieApi, "signIns", (handlers) =>
  Effect.gen(function* () {
    const connections = yield* Connections;
    const mcpServers = yield* McpSignIns;
    const onSite = Effect.provideService(Site, yield* Site);
    return handlers
      .handle(
        "service",
        Effect.fnUntraced(function* ({ payload }) {
          const { page, leadsBack, browser } = yield* connections.start(payload, {
            origin: yield* addressNow,
            browser: yield* knownBrowser("Service"),
          });
          yield* rememberBrowser("Service", browser);
          return { page, leadsBack };
        }, onSite),
      )
      .handle(
        "mcpServer",
        Effect.fnUntraced(function* ({ params, payload }) {
          const { page, browser } = yield* mcpServers.start(params.name, {
            origin: yield* addressNow,
            browser: yield* knownBrowser("McpServer"),
            client: payload.client,
            isFromShell: payload.fromShell === true,
          });
          yield* rememberBrowser("McpServer", browser);
          return page;
        }, onSite),
      )
      .handle(
        "finish",
        Effect.fnUntraced(function* ({ payload }) {
          const callback = new URLSearchParams(payload.came);
          if (payload.kind === "mcp") {
            const { end } = yield* mcpServers.finish(callback, yield* knownBrowser("McpServer"));
            return { end, connection: null };
          }
          const { end, ref } = yield* finishAtService(callback);
          return { end, connection: ref };
        }, onSite),
      );
  }),
);
