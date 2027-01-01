import { CALLBACKS } from "@loft/domain/wayBack";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";

import { makeMcpKeeper } from "../mcp/keeper.ts";
import { Connections } from "./Connections.ts";
import { originNow } from "../site/originNow.ts";
import { otherBrowser } from "./otherBrowser.ts";
import { callbackNow, knownBrowser, leadBack } from "./signInBrowser.ts";

/** Takes what the browser has brought back from a service, and does with it what the sign-in was for. */
export const finishAtService = Effect.fnUntraced(function* (callback: URLSearchParams) {
  const result = yield* (yield* Connections).finish(callback, yield* knownBrowser("Service"));
  const { end, ref, mcpServer } = result;
  if (end === "done" && ref !== null && mcpServer !== undefined) {
    const { signInWith } = yield* makeMcpKeeper();
    // The account is there whatever becomes of the server, which says itself how it does.
    yield* Effect.catchTag(signInWith(mcpServer, ref), ["NotFound", "Rejected"], (error) =>
      Effect.logWarning("An MCP server is not signed in with the new account", { server: mcpServer.name, error }),
    );
  }
  return result;
  // The account would be there, and the server without it, if the browser went away between the two.
}, Effect.uninterruptible);

/** Where services send the browser back. It ends in the app, whose own requests are signed in again. */
export const connectionsRoute = HttpRouter.add(
  "GET",
  CALLBACKS.service,
  Effect.gen(function* () {
    const callback = yield* callbackNow;
    const elsewhere = yield* otherBrowser("Service", callback);
    if (elsewhere !== undefined) {
      return elsewhere;
    }
    const { end, settings, threadId, ref, mcpServer } = yield* finishAtService(callback);
    const search = new URLSearchParams({
      ...(threadId !== undefined ? {} : settings === "keychain" ? { settings } : { section: settings }),
      ...(mcpServer === undefined ? {} : { row: mcpServer.name }),
      signedIn: end,
      ...(ref === null ? {} : { connection: ref }),
    });
    const page =
      threadId !== undefined ? UrlPath.make`threads/${threadId}` : settings === "keychain" ? "" : "connections";
    return leadBack(`${yield* originNow}/${page}?${search.toString()}`);
  }),
);
