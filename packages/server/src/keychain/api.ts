import { CookieApi } from "@loft/domain/CookieApi";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpEffect from "effect/http/HttpEffect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { currentSession } from "../auth/currentSession.ts";
import { originIn } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import { makeTakingOut } from "./takingOut.ts";

/** What the keychain holds, for the person who has just shown that it is them: they may never have seen it. */
export const keychainApi = HttpApiBuilder.group(CookieApi, "keychain", (handlers) =>
  Effect.gen(function* () {
    const site = yield* Site;
    const takeOut = yield* makeTakingOut();
    return handlers.handle(
      "takeOut",
      Effect.fnUntraced(function* ({ payload }) {
        const visitor = site.visitorOf(yield* HttpServerRequest.HttpServerRequest);
        yield* HttpEffect.appendPreResponseHandler((_request, response) =>
          Effect.succeed(HttpServerResponse.setHeader(response, "cache-control", "no-store")),
        );
        return yield* takeOut(payload, { session: yield* currentSession, origin: yield* originIn(site), visitor });
      }),
    );
  }),
);
