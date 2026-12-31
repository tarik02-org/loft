import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Schema from "effect/Schema";

import { HOOKS_PATH } from "./webhookDelivery.ts";
import { Subscriptions } from "./Subscriptions.ts";

/** The most that the protocol lets a server send at once. */
const HOOK_BODY = ByteSize.kibibytes(256);

/** Where MCP servers send events to. Who sends is known by the signature alone. */
export const eventHookRoute = HttpRouter.add(
  "POST",
  `${HOOKS_PATH}/:key`,
  Effect.gen(function* () {
    const { key } = yield* HttpRouter.schemaPathParams(Schema.Struct({ key: Schema.String }));
    return yield* (yield* Subscriptions).receive(key);
  }).pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, HOOK_BODY),
    Effect.catchTag("SchemaError", () => Effect.succeed(HttpServerResponse.empty({ status: 400 }))),
  ),
);
