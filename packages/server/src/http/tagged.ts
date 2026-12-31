import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

/** What the server has made or read, which goes only to browsers that do not have the same already. */
export const tagged = Effect.fnUntraced(function* (
  made: string | Uint8Array,
  contentType: string,
  more: Readonly<Record<string, string>>,
) {
  const digest = yield* Digest.Digest;
  const bytes = typeof made === "string" ? new TextEncoder().encode(made) : made;
  const hash = yield* Effect.orDie(digest.digestHex(Digest.sha256, bytes));
  // Weak, as it is the same for each encoding.
  const etag = `W/"${hash}"`;
  const { headers: asked } = yield* HttpServerRequest.HttpServerRequest;
  return asked["if-none-match"] === etag
    ? HttpServerResponse.empty({ status: 304, headers: { ...more, etag } })
    : HttpServerResponse.uint8Array(bytes, { contentType, headers: { ...more, etag } });
});
