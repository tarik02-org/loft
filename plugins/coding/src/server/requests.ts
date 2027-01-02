import { mimeTypeOf } from "@loft/domain/mimeType";
import { RepositoryId } from "@loft/domain/Repository";
import { fileResponse } from "@loft/plugin/server/fileResponse";
import { Requests, requestsOf } from "@loft/plugin/server/Requests";
import type { AnsweredRequests } from "@loft/plugin/server/Requests";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { BLOB, PICTURE, PLUGIN } from "../topics.ts";
import { CheckoutChanges } from "./CheckoutChanges.ts";
import { answerPicture, makePictures } from "./pictures.ts";

const Blob = Schema.Struct({
  checkout: RepositoryId,
  blob: Schema.String.check(Schema.isPattern(/^[0-9a-f]{4,64}$/)),
  /** Only for what it is called. */
  path: Schema.NonEmptyString,
});

/** A file as it was before changes that somebody looks at, by what Git calls its content. */
const answerBlob = Effect.fn("Blobs.answer")(
  function* ({ blob: read }: CheckoutChanges["Service"]) {
    const { checkout, blob, path } = yield* HttpServerRequest.schemaSearchParams(Blob);
    const name = PosixPath.name(path);

    return yield* fileResponse({ name, mimeType: mimeTypeOf(name) }, yield* read(checkout, blob), {
      cached: "private, max-age=31536000, immutable",
      version: blob,
    });
  },
  Effect.catchTags({
    NotFound: () => Effect.succeed(HttpServerResponse.text("This repository is no longer there", { status: 404 })),
    RepositoryProblem: ({ message }) => Effect.succeed(HttpServerResponse.text(message, { status: 409 })),
    EnvironmentUnavailable: ({ message }) => Effect.succeed(HttpServerResponse.text(message, { status: 503 })),
    SchemaError: () => Effect.succeed(HttpServerResponse.empty({ status: 400 })),
  }),
);

/** Files that a page shows, each of which would be too much for an answer of `CodingRpcs`. */
export const requests = Requests.addMade(
  Effect.gen(function* () {
    const pictures = yield* makePictures;
    const changes = yield* CheckoutChanges;

    return Effect.flatMap(HttpServerRequest.HttpServerRequest, ({ url, method }): AnsweredRequests => {
      const asked = method === "GET" ? url.split("?")[0] : undefined;

      switch (asked) {
        case `${requestsOf(PLUGIN)}/${PICTURE}`:
          return answerPicture(pictures);
        case `${requestsOf(PLUGIN)}/${BLOB}`:
          return answerBlob(changes);
        default:
          return Effect.succeed(HttpServerResponse.empty({ status: 404 }));
      }
    });
  }),
);
