import type { Size } from "@loft/ui/Comparison";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpClientResponse from "effect/http/HttpClientResponse";
import { imageSize } from "image-size";

/** In bytes. Photos have what cameras write before it, and a small picture with that. */
const BEGINNING = 64 * 1024;
/** From here on a picture is saved on its side, and turned as it is shown. */
const ON_ITS_SIDE = 5;

/** What is known of a file before it is loaded: how large it is, as far as that is said, or why it is not there. */
export type PictureBytes =
  | { readonly _tag: "There"; readonly bytes: number | undefined; readonly size?: Size | undefined }
  | { readonly _tag: "Missing"; readonly why: string };

/** In pixels, by how the file begins. */
const sizeIn = (beginning: Uint8Array): Size | undefined => {
  try {
    const { width, height, orientation = 1 } = imageSize(beginning);
    return width === 0 || height === 0
      ? undefined
      : orientation >= ON_ITS_SIDE
        ? { width: height, height: width }
        : { width, height };
  } catch {
    // It has no other way to say that it does not know them.
    return undefined;
  }
};

const numberIn = (said: string | undefined): number | undefined => {
  const bytes = Number(said ?? Number.NaN);
  return Number.isInteger(bytes) ? bytes : undefined;
};
const missing = (why: string): PictureBytes => ({ _tag: "Missing", why });

const beginningOf = Effect.fnUntraced(function* ({ stream }: HttpClientResponse.HttpClientResponse) {
  const begun: Array<number> = [];
  // Whoever knows no ranges sends all of it, which ends with the scope.
  yield* stream.pipe(
    Stream.takeUntil((part) => {
      for (const byte of part.subarray(0, BEGINNING - begun.length)) {
        begun.push(byte);
      }
      return begun.length >= BEGINNING;
    }),
    Stream.runDrain,
  );
  return new Uint8Array(begun);
});

/** Asks how a file begins: the answer says how large all of it is, and a picture there how many pixels it has. */
export const readPictureBytes = Effect.fn("readPictureBytes")(
  function* (url: string, { isPicture }: { readonly isPicture: boolean }) {
    const client = yield* HttpClient.HttpClient;
    const asked = HttpClientRequest.get(new URL(url, window.location.href)).pipe(
      HttpClientRequest.setHeader("range", `bytes=0-${isPicture ? BEGINNING - 1 : 0}`),
    );
    const answer = yield* HttpClient.withScope(client).execute(asked);
    const there = (bytes: number | undefined) =>
      isPicture
        ? Effect.map(beginningOf(answer), (begun): PictureBytes => ({ _tag: "There", bytes, size: sizeIn(begun) }))
        : Effect.succeed<PictureBytes>({ _tag: "There", bytes });

    return yield* HttpClientResponse.matchStatus(answer, {
      200: ({ headers }) => there(numberIn(headers["content-length"])),
      206: ({ headers }) => there(numberIn(/\/(\d+)$/.exec(headers["content-range"] ?? "")?.[1])),
      416: () => Effect.succeed<PictureBytes>({ _tag: "There", bytes: 0 }),
      orElse: ({ status, text }) =>
        Effect.map(text, (said) => missing(said === "" ? `The server answered ${status}` : said)),
    });
  },
  Effect.catchTag("HttpClientError", () => Effect.succeed(missing("It could not be loaded"))),
  Effect.scoped,
  Effect.provide(FetchHttpClient.layer),
);
