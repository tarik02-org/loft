import { BACK_PATH } from "@loft/domain/Update";
import { plainPage } from "@loft/plugin/server/plainPage";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { OwnApp } from "../updates/OwnApp.ts";

const PAGE = plainPage({
  hasMark: true,
  title: "An agent made this build of the app",
  body: '<form method="post"><button>Go back</button></form>',
});

const home = HttpServerResponse.redirect("/", { status: 303 });

/** The way back from an app of an agent that shows nothing, and so not the way there either. No app has a part in it. */
export const backRoutes = HttpRouter.use((router) =>
  Effect.gen(function* () {
    const { name, goBack } = yield* OwnApp;
    yield* router.add(
      "GET",
      BACK_PATH,
      Effect.sync(() =>
        name() === undefined
          ? home
          : HttpServerResponse.text(PAGE, {
              contentType: "text/html; charset=utf-8",
              headers: {
                "cache-control": "no-store",
                "content-security-policy":
                  "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'",
              },
            }),
      ),
    );
    yield* router.add("POST", BACK_PATH, Effect.as(goBack, home));
  }),
);
