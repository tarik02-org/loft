import { CookieApi } from "@loft/domain/CookieApi";
import * as Effect from "effect/Effect";
import * as HttpApiBuilder from "effect/http-api/HttpApiBuilder";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { Auth } from "../auth/Auth.ts";
import { originIn } from "../site/originNow.ts";
import { Site } from "../site/Site.ts";
import { DeveloperMode } from "./DeveloperMode.ts";

export const developerModeApi = HttpApiBuilder.group(CookieApi, "developerMode", (handlers) =>
  Effect.gen(function* () {
    const auth = yield* Auth;
    const site = yield* Site;
    const { turn } = yield* DeveloperMode;
    return handlers
      .handle(
        "turnOn",
        Effect.fnUntraced(function* ({ payload: { proof } }) {
          const request = yield* HttpServerRequest.HttpServerRequest;
          yield* auth.prove(proof, yield* originIn(site), site.visitorOf(request));
          yield* turn(true);
        }),
      )
      .handle("turnOff", () => turn(false));
  }),
);
