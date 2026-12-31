import * as JsonText from "@loft/utils/JsonText";
import * as Effect from "effect/Effect";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import * as Option from "effect/Option";
import { LRUCache } from "lru-cache";

/** In bytes of bodies, for all together and for each. */
const MOST = 32_000_000;
const LARGEST = 2_000_000;

interface Kept {
  readonly asks: Readonly<Record<string, string>>;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: ArrayBuffer;
}

/** What to ask with whether an answer still holds; nothing if the host gave it nothing to be known by. */
const asksOf = ({ etag, "last-modified": modified }: Readonly<Record<string, string | undefined>>) =>
  etag !== undefined
    ? { "if-none-match": etag }
    : modified !== undefined
      ? { "if-modified-since": modified }
      : undefined;

/**
 * Keeps answers to `GET` in memory, and asks the host only whether they still hold. Where they do, it is answered with
 * what is kept, as if the host had sent it again.
 *
 * An answer is known by its whole address and by what the request signs in with, so none is ever given to another
 * account. Requests that do not sign in are left alone. Those that were not needed for longest go first.
 */
export const conditional = (options: { readonly most?: number } = {}) => {
  const { most = MOST } = options;
  const kept = new LRUCache<string, Kept>({
    maxSize: most,
    maxEntrySize: Math.min(LARGEST, most),
    // It takes none that has no size.
    sizeCalculation: ({ body }) => Math.max(1, body.byteLength),
  });

  return <E, R>(client: HttpClient.HttpClient.With<E, R>) => {
    const send = (request: HttpClientRequest.HttpClientRequest) => client.postprocess(Effect.succeed(request));
    return HttpClient.transform(
      client,
      Effect.fnUntraced(function* (sent, request) {
        const { method, headers } = request;
        const url = HttpClientRequest.toUrl(request);
        const { authorization } = headers;
        if (method !== "GET" || authorization === undefined || Option.isNone(url)) {
          return yield* sent;
        }
        const key = JsonText.of([authorization, headers["accept"], url.value.href]);
        const before = kept.get(key);
        const response = yield* before === undefined ? sent : send(HttpClientRequest.setHeaders(request, before.asks));
        return yield* HttpClientResponse.matchStatus(response, {
          200: (answer) => {
            const asks = asksOf(answer.headers);
            return asks === undefined
              ? Effect.succeed(answer)
              : Effect.map(answer.arrayBuffer, (body) => {
                  // One that is too large takes the place of the last one, and is not kept.
                  kept.set(key, { asks, headers: answer.headers, body });
                  return answer;
                });
          },
          304: (answer) =>
            Effect.sync(() => {
              if (before === undefined) {
                return answer;
              }
              // What it says of limits is new, and the rest is as it was.
              const now = { ...before, headers: { ...before.headers, ...answer.headers } };
              kept.set(key, now);
              return HttpClientResponse.fromWeb(request, new Response(now.body, { headers: now.headers }));
            }),
          orElse: (answer) => Effect.succeed(answer),
        });
      }),
    );
  };
};
