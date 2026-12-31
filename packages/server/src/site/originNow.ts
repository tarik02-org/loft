import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";

import { Site } from "./Site.ts";

/** Under which address the browser has Loft open. The guard lets no request pass that was sent to another host. */
export const originIn = ({ originOf }: Site["Service"]) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ headers }) =>
    Effect.orDie(Effect.fromNullishOr(originOf(headers))),
  );
export const originNow = Effect.flatMap(Site, originIn);

/** By which address people know this Loft: where a service is to lead back to, as it was told once. */
export const addressNow = Effect.flatMap(Site, ({ calledAt }) =>
  Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ headers }) =>
    Effect.orDie(Effect.map(Effect.fromNullishOr(calledAt(headers)), ({ origin }) => origin)),
  ),
);
