import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

/** What is known of a picture before it is loaded: how many bytes it has, if that is said, or why it is not there. */
export type PictureBytes =
  | { readonly _tag: "There"; readonly bytes: number | undefined }
  | { readonly _tag: "Missing"; readonly why: string };

const there = (said: string | undefined): PictureBytes => {
  const bytes = Number(said ?? Number.NaN);
  return { _tag: "There", bytes: Number.isInteger(bytes) ? bytes : undefined };
};
const missing = (why: string): PictureBytes => ({ _tag: "Missing", why });

/** Asks for the first byte of a picture, whose answer says how large all of it is. */
export const readPictureBytes = Effect.fn("readPictureBytes")(
  function* (url: string) {
    const client = yield* HttpClient.HttpClient;
    const asked = HttpClientRequest.get(new URL(url, window.location.href)).pipe(
      HttpClientRequest.setHeader("range", "bytes=0-0"),
    );
    // Whoever knows no ranges begins to send all of it, which ends with the scope.
    const answer = yield* HttpClient.withScope(client).execute(asked);

    return yield* HttpClientResponse.matchStatus(answer, {
      200: ({ headers }) => Effect.succeed(there(headers["content-length"])),
      206: ({ headers }) => Effect.succeed(there(/\/(\d+)$/.exec(headers["content-range"] ?? "")?.[1])),
      416: () => Effect.succeed(there("0")),
      orElse: ({ status, text }) =>
        Effect.map(text, (said) => missing(said === "" ? `The server answered ${status}` : said)),
    });
  },
  Effect.catchTag("HttpClientError", () => Effect.succeed(missing("It could not be loaded"))),
  Effect.scoped,
  Effect.provide(FetchHttpClient.layer),
);
