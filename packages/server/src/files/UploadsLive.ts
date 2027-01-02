import { ask } from "@loft/database/Store";
import type { Stored } from "@loft/database/Store";
import type { AttachmentId } from "@loft/domain/Attachment";
import { NotFound } from "@loft/domain/error";
import { mimeTypeOf } from "@loft/domain/mimeType";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Bytes from "effect/Bytes";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { PART } from "../blobs/sealedBlobs.ts";
import { AttachmentStore } from "./AttachmentStore.ts";
import { AttachmentStoreLive } from "./AttachmentStoreLive.ts";
import { StoredFiles } from "./StoredFiles.ts";
import { UploadMoved, Uploads } from "./Uploads.ts";
import type { Upload } from "./Uploads.ts";
import { UploadStore } from "./UploadStore.ts";
import { UploadStoreLive } from "./UploadStoreLive.ts";

/** One part is stored while the next one comes. */
const PARTS_AT_ONCE = 2;

const unlessMoved = (write: Stored<boolean>) =>
  Effect.flatMap(ask(write), (isDone) => (isDone ? Effect.void : Effect.fail(new UploadMoved())));

export const makeUploads = Effect.fn("makeUploads")(function* () {
  const uploads = yield* UploadStore;
  const attachments = yield* AttachmentStore;
  const stored = yield* StoredFiles;

  const begin = Effect.fn("Uploads.begin")(function* (id: AttachmentId, { name, size }: Pick<Upload, "name" | "size">) {
    const { id: fileId } = yield* stored.begin;
    yield* ask(uploads.add({ id, name, size, fileId }));
  });

  const get = Effect.fn("Uploads.get")(function* (id: AttachmentId) {
    const upload = yield* ask(uploads.get(id));
    if (upload !== undefined) {
      return upload;
    }
    const { name, size } = (yield* ask(attachments.get(id))) ?? (yield* new NotFound({ entity: "Attachment", id }));
    return { name, size, at: size };
  });

  const write = Effect.fn("Uploads.write")(function* <E, R>(
    id: AttachmentId,
    from: number,
    content: Stream.Stream<Uint8Array, E, R>,
  ) {
    const upload = (yield* ask(uploads.get(id))) ?? (yield* new NotFound({ entity: "Attachment", id }));
    if (upload.at !== from) {
      return yield* new UploadMoved();
    }
    const { name, size } = upload;
    const file = yield* stored.goOn(upload.fileId);
    const rest = upload.rest === null ? new Uint8Array() : yield* file.unseal(upload.rest);
    const beginning = from - rest.length;
    let { at, hashes } = upload;
    let isBroken = false;

    const finish = Effect.gen(function* () {
      const fileId = yield* file.settle(hashes);
      yield* unlessMoved(uploads.finish(id, { from: at, fileId, mimeType: mimeTypeOf(name) }));
      if (fileId !== file.id) {
        // If the store does not answer, the next sweep takes it away.
        yield* Effect.ignore(file.forget);
      }
    });
    // BOUNDARY: An interrupted byte source of any error type leaves a resumable prefix, not a complete file.
    const untilItBreaks = Stream.catch(content, () => {
      isBroken = true;
      return Stream.empty;
    });
    yield* ByteSource.inParts(Stream.concat(Stream.make(rest), untilItBreaks), PART).pipe(
      Stream.mapEffect(
        Effect.fnUntraced(function* (bytes: Uint8Array, nth: number) {
          const end = beginning + nth * PART + bytes.length;
          const isWhole = bytes.length === PART || end === size;
          return { end, bytes, hash: isWhole ? yield* file.put(beginning / PART + nth, bytes) : undefined };
        }),
        { concurrency: PARTS_AT_ONCE },
      ),
      Stream.runForEach(
        Effect.fnUntraced(function* ({ end, bytes, hash }) {
          if (hash !== undefined) {
            hashes = Bytes.concat([hashes, hash]);
            yield* end === size ? finish : unlessMoved(uploads.advance(id, { from: at, at: end, hash }));
            at = end;
          } else if (end > at && (isBroken || at === from)) {
            yield* unlessMoved(uploads.hold(id, { from: at, at: end, rest: yield* file.seal(bytes) }));
            at = end;
          }
        }),
      ),
    );
    if (size === 0) {
      yield* finish;
    }
    return at;
  });

  const remove = Effect.fn("Uploads.remove")(function* (id: AttachmentId) {
    const upload = yield* ask(uploads.get(id));
    if (upload !== undefined) {
      yield* ask(uploads.remove(id));
      // If the store does not answer, the next sweep takes it away.
      yield* Effect.ignore(Effect.flatMap(stored.goOn(upload.fileId), (file) => file.forget));
    }
  });

  return Uploads.of({ begin, get, write, remove });
});

export const UploadsLive = Layer.effect(Uploads, makeUploads()).pipe(
  Layer.provide([AttachmentStoreLive, UploadStoreLive]),
);
