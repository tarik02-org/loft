import { AttachmentId, MAX_SIZE } from "@loft/domain/Attachment";
import type { NotFound } from "@loft/domain/error";
import { DataStore, ERRORS, Server, Upload } from "@tus/server";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Stream from "effect/Stream";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";
import { Uploads } from "./Uploads.ts";
import type { UploadMoved } from "./Uploads.ts";

// Uploads by the protocol of https://tus.io: how far one is lies in the database, so a request may break off, and the next
// one may come to another server. docs/internals/files.md

/** A connection can hang without closing. */
const STALLED = Duration.minutes(2);

/** In a line for the person. The log has what the store said. */
export const STORE_SAID = {
  Missing: "It's missing from the storage",
  Damaged: "It was changed where files are stored",
  Unavailable: "The file storage isn't responding",
} as const satisfies Record<BlobProblem["reason"]["_tag"], string>;

/** What the protocol answers. */
const answerTo = (
  problem: NotFound | UploadMoved | BlobProblem,
): Effect.Effect<never, { readonly status_code: number; readonly body: string }> => {
  switch (problem._tag) {
    case "NotFound":
      return Effect.fail(ERRORS.FILE_NOT_FOUND);
    case "UploadMoved":
      return Effect.fail(ERRORS.INVALID_OFFSET);
    case "BlobProblem":
      return Effect.andThen(
        Effect.logWarning("Files cannot be stored or read", { error: problem }),
        Effect.fail({ status_code: 503, body: STORE_SAID[problem.reason._tag] }),
      );
  }
};

export const makeTus = Effect.fn("makeTus")(function* (path: string) {
  const uploads = yield* Uploads;
  const random = yield* SecureRandom.SecureRandom;
  const runHere = Effect.runPromiseWith(yield* Effect.context());
  const run = <A>(effect: Effect.Effect<A, NotFound | UploadMoved | BlobProblem>): Promise<A> =>
    runHere(
      effect.pipe(
        Effect.tapDefect((defect) => Effect.logError("An upload failed", { error: defect })),
        Effect.catchTag(["NotFound", "BlobProblem", "UploadMoved"], answerTo),
      ),
    );
  const datastore = Object.assign(new DataStore(), {
    extensions: ["creation", "creation-with-upload", "termination"],
    create: (upload: Upload) =>
      run(
        Effect.as(
          uploads.begin(AttachmentId.make(upload.id), {
            name: upload.metadata?.["filename"] ?? "",
            size: upload.size ?? 0,
          }),
          upload,
        ),
      ),
    write: (content: AsyncIterable<Uint8Array>, id: string, from: number) =>
      run(
        uploads.write(
          AttachmentId.make(id),
          from,
          Stream.fromAsyncIterable(content, () => "BrokenOff" as const).pipe(
            Stream.timeoutOrElse({ duration: STALLED, orElse: () => Stream.fail("BrokenOff" as const) }),
          ),
        ),
      ),
    getUpload: (id: string) =>
      run(
        Effect.map(
          uploads.get(AttachmentId.make(id)),
          ({ size, at, name }) => new Upload({ id, size, offset: at, metadata: { filename: name } }),
        ),
      ),
    remove: (id: string) => run(uploads.remove(AttachmentId.make(id))),
  });
  return new Server({
    path,
    datastore,
    maxSize: MAX_SIZE,
    relativeLocation: true,
    // The app is where the server is.
    allowedOrigins: () => false,
    namingFunction: () => run(random.uuidV4()),
    onUploadCreate: (_request, { metadata }) =>
      metadata?.["filename"] ? Promise.resolve({}) : Promise.reject(ERRORS.INVALID_METADATA),
    // The other request about it goes on, so whoever sends this one asks again how far it is.
    onResponseError: (_request, error) =>
      error === ERRORS.ERR_LOCK_TIMEOUT || error === ERRORS.ABORTED
        ? { status_code: 423, body: "Another request writes to it" }
        : undefined,
  });
});
