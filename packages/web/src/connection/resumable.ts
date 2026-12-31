import type { Place, SentAnswer } from "@loft/client/connection/place";
import { sendingOf } from "@loft/client/connection/resuming";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { defaultOptions } from "tus-js-client";

/** In one request. A proxy may let no more through, or for no longer. */
const PIECE = 16 * 1024 * 1024;
/** Whether no other sending of this page or of another tab has this name, until the scope closes. */
const alone = (name: string) => {
  // Browsers have them only where the connection is encrypted.
  const locks = Option.getOrUndefined(Option.fromNullishOr(navigator.locks));
  return locks === undefined
    ? Effect.succeed(false)
    : Effect.gen(function* () {
        const isOver = yield* Deferred.make<void>();
        const run = Effect.runPromiseWith(yield* Effect.context());
        let released: Promise<unknown> | undefined;
        // Whoever comes right after it finds it free.
        yield* Effect.addFinalizer(() =>
          Effect.andThen(
            Deferred.succeed(isOver, undefined),
            Effect.promise(() => Promise.resolve(released)),
          ),
        );
        return yield* Effect.callback<boolean>((resume) => {
          released = locks.request(name, { ifAvailable: true }, (lock) => {
            resume(Effect.succeed(lock !== null));
            return lock === null ? undefined : run(Deferred.await(isOver));
          });
        });
      });
};

export const resumable: Place["resumable"] = Effect.fnUntraced(function* (path, file) {
  if (!(file instanceof Blob)) {
    return yield* Effect.die(new Error("A page sends only files and what is like them"));
  }
  const { upload, send, forget } = sendingOf({
    from: file,
    file,
    endpoint: `${window.location.origin}${path}`,
    chunkSize: PIECE,
  });
  // Another file may have the name and size of a picture that was never a file.
  if (file instanceof File) {
    const mark = yield* Effect.promise(() => defaultOptions.fingerprint(file, upload.options));
    if (yield* alone(mark)) {
      upload.options.storeFingerprintForResuming = true;
      const [before] = yield* Effect.promise(() => upload.findPreviousUploads());
      if (before !== undefined) {
        upload.resumeFromPreviousUpload(before);
      }
    }
  }
  return {
    send: (onProgress) =>
      send(onProgress).pipe(
        // A browser says of a file that somebody changed on the disk only that nothing was sent.
        Effect.tapError(() => Effect.tryPromise(() => file.slice(0, 1).arrayBuffer())),
        Effect.catchTag("UnknownError", () =>
          Effect.succeed<SentAnswer>({ _tag: "Refused", status: 400, says: `${file.name} changed during the upload` }),
        ),
      ),
    forget,
  };
});
