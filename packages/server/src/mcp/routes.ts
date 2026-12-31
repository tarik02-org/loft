import { clientMetadata } from "@loft/mcp/McpOAuth";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { otherBrowser } from "../credentials/otherBrowser.ts";
import { callbackNow, knownBrowser, leadBack } from "../credentials/signInBrowser.ts";
import { originNow } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import { CALLBACK, CLIENT_NAME, DOCUMENT, McpSignIns, settingsUrl } from "./McpSignIns.ts";

/** Where an authorization server sends the browser back. It ends in the app, whose own requests are signed in again. */
const callbackRoute = HttpRouter.add(
  "GET",
  CALLBACK,
  Effect.gen(function* () {
    const callback = yield* callbackNow;
    const elsewhere = yield* otherBrowser("McpServer", callback);
    if (elsewhere !== undefined) {
      return elsewhere;
    }
    const { end, name } = yield* (yield* McpSignIns).finish(callback, yield* knownBrowser("McpServer"));
    return leadBack(settingsUrl(yield* originNow, name, end));
  }),
);

const documentRoute = HttpRouter.add(
  "GET",
  DOCUMENT,
  Effect.gen(function* () {
    const clientMetadataUrl = yield* (yield* McpSignIns).documentUrl;
    return clientMetadataUrl === null
      ? HttpServerResponse.empty({ status: 404 })
      : HttpServerResponse.jsonUnsafe(
          clientMetadata({
            clientMetadataUrl,
            redirectUrl: `${(yield* Site).home}${CALLBACK}`,
            clientName: CLIENT_NAME,
          }),
        );
  }),
);

export const mcpRoutes = Layer.merge(callbackRoute, documentRoute);
