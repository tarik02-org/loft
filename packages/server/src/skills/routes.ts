import { OfferId, SkillOffer } from "@loft/domain/Skill";
import * as ByteSource from "@loft/utils/ByteSource";
import * as ByteSize from "effect/ByteSize";
import * as Effect from "effect/Effect";
import * as HttpRouter from "effect/http/HttpRouter";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { fileResponse } from "@loft/plugin/server/fileResponse";
import { mimeTypeOf } from "@loft/domain/mimeType";
import { Skills } from "./Skills.ts";

const encodeSkillOffer = HttpServerResponse.schemaJson(SkillOffer);
const decodeSkillFileRequest = HttpRouter.schemaParams(
  Schema.Struct({ digest: Schema.NonEmptyString, name: Schema.NonEmptyString, offer: Schema.optionalKey(OfferId) }),
);

/** Looks for skills in a zip archive. Like every look, it stores nothing. */
const skillUploadRoute = HttpRouter.add(
  "POST",
  "/api/skill-uploads",
  Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const offer = yield* (yield* Skills).unpack(new Uint8Array(yield* request.arrayBuffer));
    return yield* Effect.orDie(encodeSkillOffer(offer));
  }).pipe(
    Effect.provideService(HttpServerRequest.MaxBodySize, ByteSize.mebibytes(50)),
    Effect.catchTags({
      HttpServerError: () => Effect.succeed(HttpServerResponse.text("The archive is too large", { status: 413 })),
      Rejected: ({ message }) => Effect.succeed(HttpServerResponse.text(message, { status: 409 })),
    }),
  ),
);

/** What a file of a skill has in it, also of one that was only found (`offer`). */
const skillFileRoute = HttpRouter.add(
  "GET",
  "/api/skill-files/:digest",
  Effect.gen(function* () {
    const { digest, name, offer } = yield* decodeSkillFileRequest;
    const bytes = yield* (yield* Skills).content(digest, offer);
    return yield* fileResponse({ name, mimeType: mimeTypeOf(name) }, ByteSource.fromBytes(bytes), {
      cached: "private, max-age=31536000, immutable",
    });
  }).pipe(
    Effect.catchTags({
      NotFound: () => Effect.succeed(HttpServerResponse.empty({ status: 404 })),
      SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
    }),
  ),
);

export const skillRoutes = Layer.merge(skillUploadRoute, skillFileRoute);
