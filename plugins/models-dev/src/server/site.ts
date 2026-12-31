import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import { identity } from "effect/Function";
import * as HttpClient from "effect/http/HttpClient";
import type { HttpClientError } from "effect/http/HttpClientError";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";

import { Index, MakersDocument, makersOf, ServiceDocument, serviceOf } from "./documents.ts";

/** Why a document was not taken, in words for a person. */
export class NotRead extends Schema.TaggedError<NotRead>()("NotRead", {
  path: Schema.String,
  detail: Schema.String,
}) {
  override get message(): string {
    return `${this.path}: ${this.detail}`;
  }
}

const PATIENCE = "1 minute";
/** The largest document has a million. */
const MOST_BYTES = 30_000_000;

const decodeIndex = Schema.decodeEffect(Schema.fromJsonString(Index));
const decodeMakers = Schema.decodeEffect(Schema.fromJsonString(MakersDocument));
const decodeService = Schema.decodeEffect(Schema.fromJsonString(ServiceDocument));

/**
 * Asks models.dev. Nothing of who asks is sent: no header but that of the version that is known, and no trace, which
 * the client would add by itself.
 */
export const ask = Effect.fn("ModelsDev.ask")(
  function* (site: string, path: string, version: string | null) {
    const request = HttpClientRequest.get(`${site}${path}`).pipe(
      version === null ? identity : HttpClientRequest.setHeader("if-none-match", version),
    );
    const response = yield* (yield* HttpClient.HttpClient).execute(request);
    return yield* HttpClientResponse.matchStatus(response, {
      200: ({ stream, headers }) =>
        stream.pipe(
          Stream.limitBytes<HttpClientError | NotRead, never>(MOST_BYTES, () =>
            Stream.fail(new NotRead({ path, detail: "it answers without an end" })),
          ),
          Stream.decodeText(),
          Stream.mkString,
          Effect.map((text) => ({ text, version: headers["etag"] ?? "" })),
        ),
      304: () => Effect.undefined,
      orElse: ({ status }) => Effect.fail(new NotRead({ path, detail: `it answered ${status}` })),
    });
  },
  (asked, _site, path) =>
    asked.pipe(
      Effect.timeout(PATIENCE),
      Effect.catchTags({
        HttpClientError: () => Effect.fail(new NotRead({ path, detail: "it can't be reached" })),
        TimeoutError: () => Effect.fail(new NotRead({ path, detail: "it does not answer" })),
      }),
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    ),
);

const nonsense = (path: string) => new NotRead({ path, detail: "what it answered makes no sense" });
const read = Effect.fnUntraced(function* <Document, Of>(
  path: string,
  text: string,
  decode: (text: string) => Effect.Effect<Document, Schema.SchemaError>,
  take: (document: Document) => Of | undefined,
) {
  const taken = take(yield* Effect.catchTag(decode(text), "SchemaError", () => nonsense(path)));
  return taken ?? (yield* nonsense(path));
});

const INDEX = "/experimental/v2.0/index.json";
/** The hash of each service's document, which says whether it has changed. */
export const readIndex = Effect.fnUntraced(function* (site: string) {
  const answer = yield* ask(site, INDEX, null);
  return yield* read(INDEX, answer?.text ?? "", decodeIndex, ({ providers }) =>
    Object.keys(providers).length === 0
      ? undefined
      : new Map(Object.entries(providers).map(([id, { hash }]) => [id, hash])),
  );
});

export const readService = Effect.fnUntraced(function* (site: string, id: string) {
  const path = UrlPath.make`/experimental/v2.0/providers/${id}.json`;
  const answer = yield* ask(site, path, null);
  return yield* read(path, answer?.text ?? "", decodeService, (document) =>
    document.id === id ? serviceOf(document) : undefined,
  );
});

const MAKERS = "/models.json";
/** Nothing if it is still the version that is known. */
export const readMakers = Effect.fnUntraced(function* (site: string, known: string | null) {
  const answer = yield* ask(site, MAKERS, known);
  return answer === undefined
    ? undefined
    : { version: answer.version, data: yield* read(MAKERS, answer.text, decodeMakers, makersOf) };
});
