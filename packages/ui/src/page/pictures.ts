import { answerOf } from "@loft/utils/answering";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Base64 from "effect/encoding/Base64";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientResponse from "effect/http/HttpClientResponse";

import { clipboardOf } from "#/base/copying.ts";
import { showFailure } from "#/base/toasts.tsx";
import { download, saveBytes } from "#/page/download.ts";

const NAME = "data-picture";
const WHOLE = "data-picture-whole";

/** For a picture that can be copied and saved, by the name that it has as a file. `LinkMenu` has the menu for it. */
export const pictureNamed = (name: string) => ({ [NAME]: name });
/** For one that is all that its page shows, which the key for copying means. */
export const wholePicture = (name: string) => ({ ...pictureNamed(name), [WHOLE]: "" });

export interface NamedPicture {
  readonly url: string;
  readonly name: string;
}

/** The picture that something happened on, if it is one of these. */
export const pictureAt = (target: EventTarget | null): NamedPicture | undefined => {
  const name = target instanceof HTMLImageElement ? target.getAttribute(NAME) : null;
  return target instanceof HTMLImageElement && name !== null ? { url: target.src, name } : undefined;
};

/** The one that a page shows and nothing else. */
export const wholePictureIn = (page: Element): string | undefined =>
  page.querySelector<HTMLImageElement>(`img[${WHOLE}]`)?.src;

class NoPicture extends Schema.TaggedError<NoPicture>()("NoPicture", { message: Schema.String }) {}

const addressOf = (url: string) => new URL(url, window.location.href);
const isOwn = ({ origin }: URL) => origin === window.location.origin;

/** A website is asked again, and in the simplest way: what the page has shown came without leave to read it. */
const askElsewhere = <A, E, R>(asking: Effect.Effect<A, E, R>) =>
  asking.pipe(
    Effect.provideService(FetchHttpClient.RequestInit, { cache: "no-store", referrerPolicy: "no-referrer" }),
    Effect.provideService(HttpClient.TracerPropagationEnabled, false),
  );

const bytesOf = Effect.fnUntraced(function* (address: URL) {
  const own = isOwn(address);
  const asking = HttpClient.get(address);
  const answer = yield* (own ? asking : askElsewhere(asking)).pipe(
    Effect.catchTag(
      "HttpClientError",
      () => new NoPicture({ message: own ? "Loft can't be reached" : "its website doesn't allow it" }),
    ),
  );
  const bytes = yield* HttpClientResponse.matchStatus(answer, {
    200: ({ arrayBuffer }) =>
      Effect.catchTag(arrayBuffer, "HttpClientError", () => new NoPicture({ message: "the connection was lost" })),
    404: () => Effect.fail(new NoPicture({ message: "it's no longer there" })),
    orElse: ({ status }) => Effect.fail(new NoPicture({ message: `the server answered ${status}` })),
  });
  const [type = ""] = (answer.headers["content-type"] ?? "").split(";");
  return new Blob([bytes], { type });
}, Effect.provide(FetchHttpClient.layer));

const SVG = "image/svg+xml";

const opened = Effect.fnUntraced(function* (bytes: Blob) {
  const read = new Uint8Array(yield* Effect.promise(() => bytes.arrayBuffer()));
  const image = new Image();
  // From an address of a blob, Chromium gives nobody a drawing with HTML in it.
  image.src = `data:${bytes.type};base64,${Base64.encode(read)}`;
  yield* Effect.tryPromise({
    try: () => image.decode(),
    catch: () => new NoPicture({ message: "this browser can't show it" }),
  });
  return image;
});

/** The same drawing, which says how large it is: of one that does not, Firefox puts nothing on a canvas. */
const withSize = Effect.fnUntraced(function* (bytes: Blob, { naturalWidth, naturalHeight }: HTMLImageElement) {
  const text = yield* Effect.promise(() => bytes.text());
  const drawing = new DOMParser().parseFromString(text, SVG);
  drawing.documentElement.setAttribute("width", String(naturalWidth));
  drawing.documentElement.setAttribute("height", String(naturalHeight));
  return new Blob([new XMLSerializer().serializeToString(drawing)], { type: SVG });
});

/** Draws it in its own size: a clipboard takes nothing but PNG. Of one that moves this is how it begins. */
const drawn = Effect.fnUntraced(function* (bytes: Blob) {
  const first = yield* opened(bytes);
  const image = bytes.type === SVG ? yield* opened(yield* withSize(bytes, first)) : first;
  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  // Firefox knows none for a drawing that does not say it.
  if (canvas.width === 0 || canvas.height === 0) {
    return yield* new NoPicture({ message: "it doesn't say how large it is" });
  }
  canvas.getContext("2d")?.drawImage(image, 0, 0);
  const png = yield* Effect.callback<Blob | null>((resume) => {
    canvas.toBlob((made) => {
      resume(Effect.succeed(made));
    }, "image/png");
  });
  return png ?? (yield* new NoPicture({ message: "it's too large" }));
});

const pngOf = Effect.fnUntraced(function* (url: string) {
  const bytes = yield* bytesOf(addressOf(url));
  return bytes.type === "image/png" ? bytes : yield* drawn(bytes);
});

/** Copies a picture, and tells then whether it did. If not, it is said why. */
export const copyPicture = (url: string, onEnded?: (isCopied: boolean) => void): void => {
  const clipboard = clipboardOf(navigator);
  const png = clipboard === undefined ? undefined : Effect.runPromise(pngOf(url));
  const writing =
    clipboard === undefined || png === undefined
      ? Effect.fail(new NoPicture({ message: "the browser allows it only over HTTPS" }))
      : Effect.tryPromise({
          // It goes in before it is here: Safari lets a page copy only right after a click.
          try: () => clipboard.write([new ClipboardItem({ "image/png": png })]),
          catch: (refused) => new NoPicture({ message: refused instanceof Error ? refused.message : String(refused) }),
        }).pipe(
          // Of a picture that did not come, a browser says only that nothing was written.
          Effect.tapError(() => answerOf(() => png)),
        );
  Effect.runCallback(writing, {
    onExit: (exit) => {
      if (Exit.isFailure(exit)) {
        showFailure("Couldn't copy the image", Cause.squash(exit.cause));
      }
      onEnded?.(Exit.isSuccess(exit));
    },
  });
};

/** Has the browser save a picture. It would leave the page for one from elsewhere, so that is read first. */
export const savePicture = ({ url, name }: NamedPicture): void => {
  const address = addressOf(url);
  if (isOwn(address)) {
    download(url, name);
    return;
  }
  Effect.runCallback(bytesOf(address), {
    onExit: (exit) => {
      if (Exit.isSuccess(exit)) {
        saveBytes(exit.value, name);
      } else {
        showFailure("Couldn't download the image", Cause.squash(exit.cause));
      }
    },
  });
};
