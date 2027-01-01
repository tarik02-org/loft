import * as Effect from "effect/Effect";
import { Upload } from "tus-js-client";
import type { UploadOptions } from "tus-js-client";

import { ConnectionLost } from "#/connection/place.ts";
import type { FileAnswer, FileRequest, PickedFile, SentAnswer } from "#/connection/place.ts";

/** Up to this it goes with the request that tells of it. */
const AT_ONCE = 1024 * 1024;

interface SendingOptions extends Pick<UploadOptions, "headers" | "fileReader" | "fingerprint"> {
  /** What the library reads the file from. */
  readonly from: Upload["file"];
  readonly file: Pick<PickedFile, "name" | "size">;
  /** Where it goes, in full. */
  readonly endpoint: string;
  /** How much of it goes in one request. */
  readonly chunkSize: number;
}

/** A file on its way by the protocol of https://tus.io, for a place that has a `File` or what is like one. */
export function sendingOf({ from, file, ...options }: SendingOptions) {
  /** Why the server does not take it. */
  let refusal: FileAnswer | undefined;
  const upload = new Upload(from, {
    ...options,
    metadata: { filename: file.name },
    uploadDataDuringCreation: file.size <= AT_ONCE,
    storeFingerprintForResuming: false,
    removeFingerprintOnSuccess: true,
    // It is called again by who knows how long to wait.
    retryDelays: null,
    onBeforeRequest: () => {
      refusal = undefined;
    },
    onAfterResponse: (request, response) => {
      const status = response.getStatus();
      const isOfLoft = typeof response.getHeader("Tus-Resumable") === "string";
      const isFine = status >= 200 && status < 300;
      // 401 and 403 come before the protocol, and a proxy may say 413. All else that is not Loft's is of one that finds no
      // server. A request that another one was in the way of, or that found the file gone, is sent anew.
      if (!isFine && (isOfLoft ? ![404, 409, 410, 423].includes(status) : [401, 403, 413].includes(status))) {
        refusal = { status, says: response.getBody() };
      }
      // The library would take any of these for a file that is gone, and begin it anew.
      if (request.getMethod() === "HEAD" && !isFine && !(isOfLoft && status === 404)) {
        throw new Error("Nobody said how much of it is there");
      }
    },
  });
  return {
    upload,
    send: (onProgress: FileRequest["onProgress"]) =>
      Effect.callback<SentAnswer, ConnectionLost>((resume) => {
        Object.assign(upload.options, {
          onProgress: (sent: number, all: number) => {
            onProgress(all === 0 ? 1 : sent / all);
          },
          onSuccess: () => {
            resume(Effect.succeed({ _tag: "Kept", id: upload.url?.split("/").at(-1) ?? "" }));
          },
          onError: () => {
            resume(
              refusal === undefined
                ? Effect.fail(new ConnectionLost())
                : Effect.succeed({ _tag: "Refused", ...refusal }),
            );
          },
        });
        upload.start();
        return Effect.promise(() => upload.abort());
      }),
    // BOUNDARY: Stopping locally does not depend on the server accepting deletion of the partial upload.
    forget: Effect.ignore(Effect.tryPromise(() => upload.abort(true))),
  };
}
