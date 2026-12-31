import { imageTypeOf, isShownToModels, MAX_IMAGE_SIZE } from "@loft/domain/Attachment";
import type { Attachment, AttachmentId, ImageType } from "@loft/domain/Attachment";
import type { Image } from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { imageSize } from "image-size";

import type { Images } from "../environments/fileTools.ts";
import type { Attachments } from "./Attachments.ts";

const MAX_IMAGE_DIMENSION = 65_535;
/** Caps uncompressed RGBA around 256 MiB, well below pi-images' 512 MiB WASM ceiling. */
const MAX_IMAGE_PIXELS = 64_000_000;
const CHECK_LIMITS = {
  maxWidth: MAX_IMAGE_DIMENSION,
  maxHeight: MAX_IMAGE_DIMENSION,
  maxBytes: Math.ceil((MAX_IMAGE_SIZE * 4) / 3),
};

const PNG_HEADER_BYTES = 8;
const PNG_IDAT = 0x49_44_41_54;
const PNG_IEND = 0x49_45_4e_44;

const declaredDimensions = (bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined => {
  try {
    const { width, height } = imageSize(bytes);
    return { width, height };
  } catch {
    return undefined;
  }
};

/**
 * Verifies that a PNG's concatenated IDAT zlib stream inflates cleanly to EOF with a valid Adler-32 trailer.
 * pi-images stops decoding once all scanlines are read, which can miss truncated zlib trailers that stricter decoders reject.
 */
const hasCompletePngZlib = (bytes: Uint8Array, maxDecodedBytes: number): Effect.Effect<boolean> => {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let offset = PNG_HEADER_BYTES;
  let hasIdat = false;
  let hasIend = false;
  while (offset + 12 <= bytes.length) {
    const length = view.getUint32(offset);
    const type = view.getUint32(offset + 4);
    const nextOffset = offset + 12 + length;
    if (nextOffset > bytes.length) {
      return Effect.succeed(false);
    }
    if (type === PNG_IDAT) {
      hasIdat = true;
    }
    if (type === PNG_IEND) {
      hasIend = true;
      break;
    }
    offset = nextOffset;
  }
  if (!hasIdat || !hasIend) {
    return Effect.succeed(false);
  }
  return Stream.fromReadableStream({
    evaluate: () => {
      let pos = PNG_HEADER_BYTES;
      return new ReadableStream<Uint8Array<ArrayBuffer>>({
        pull(controller) {
          while (pos + 12 <= bytes.length) {
            const length = view.getUint32(pos);
            const type = view.getUint32(pos + 4);
            const dataStart = pos + 8;
            pos += 12 + length;
            if (type === PNG_IDAT && length > 0) {
              controller.enqueue(bytes.slice(dataStart, dataStart + length));
              return;
            }
            if (type === PNG_IEND) {
              break;
            }
          }
          controller.close();
        },
      }).pipeThrough(new DecompressionStream("deflate"));
    },
    onError: () => "invalid" as const,
  }).pipe(
    Stream.runFoldEffect(
      () => 0,
      (total, chunk) => {
        const next = total + chunk.byteLength;
        return next > maxDecodedBytes ? Effect.fail("invalid" as const) : Effect.succeed(next);
      },
    ),
    Effect.as(true),
    Effect.orElseSucceed(() => false),
  );
};

/**
 * Verifies that `bytes` decode as a valid inline image (PNG, JPEG, GIF, or WebP) and returns its detected MIME type.
 * Rejects malformed/truncated files and oversized pixel dimensions before decoding so checks stay bounded.
 */
export const validateImage = Effect.fnUntraced(function* (
  images: Images,
  bytes: Uint8Array,
): Effect.fn.Return<ImageType | undefined> {
  if (bytes.length === 0 || bytes.length > MAX_IMAGE_SIZE) {
    return undefined;
  }
  const detected = imageTypeOf(bytes);
  if (detected === undefined) {
    return undefined;
  }
  const declared = declaredDimensions(bytes);
  if (
    declared === undefined ||
    declared.width <= 0 ||
    declared.height <= 0 ||
    declared.width > MAX_IMAGE_DIMENSION ||
    declared.height > MAX_IMAGE_DIMENSION ||
    declared.width * declared.height > MAX_IMAGE_PIXELS
  ) {
    return undefined;
  }
  if (detected === "image/png") {
    // 16-bit RGBA is at most 8 bytes/pixel, and Adam7 interlacing has at most 2*height + 7 filter bytes.
    const maxDecodedBytes = declared.width * declared.height * 8 + declared.height * 2 + 8;
    if (!(yield* hasCompletePngZlib(bytes, maxDecodedBytes))) {
      return undefined;
    }
  }
  const prepared = yield* Effect.tryPromise(() => images.prepare(bytes, detected, CHECK_LIMITS)).pipe(
    Effect.tapError((error) => Effect.logWarning("Image validation failed", { mimeType: detected, error })),
    Effect.orElseSucceed(() => undefined),
  );
  return prepared === undefined ? undefined : detected;
});

export interface ShownImages {
  readonly images: ReadonlyArray<Image & { readonly id: AttachmentId }>;
  /** Image attachments whose bytes could not be decoded and so fall back to plain files. */
  readonly undecodable: ReadonlySet<AttachmentId>;
}

/**
 * Those of the files that a model is shown inline, after verifying their bytes decode cleanly. What is gone or too
 * large is left out; what fails decoding is listed in `undecodable` so it stays a plain file attachment.
 */
export const shownImages = Effect.fnUntraced(function* (
  attachments: Pick<Attachments["Service"], "open">,
  images: Images,
  files: ReadonlyArray<Attachment>,
): Effect.fn.Return<ShownImages> {
  const shown: Array<Image & { readonly id: AttachmentId }> = [];
  const undecodable = new Set<AttachmentId>();
  for (const { id, name, mimeType } of files.filter(isShownToModels)) {
    const bytes = yield* attachments.open(id).pipe(
      Effect.flatMap((opened) =>
        opened.size > MAX_IMAGE_SIZE ? Effect.undefined : Stream.mkUint8Array(ByteSource.content(opened)),
      ),
      Effect.catchTag("NotFound", () => Effect.undefined),
      Effect.orDie,
    );
    if (bytes === undefined) {
      continue;
    }
    const validType = yield* validateImage(images, bytes);
    if (validType === undefined) {
      yield* Effect.logWarning("Attachment could not be decoded as an image; falling back to plain file", {
        id,
        name,
        mimeType,
      });
      undecodable.add(id);
    } else {
      shown.push({ id, mimeType: validType, bytes });
    }
  }
  return { images: shown, undecodable };
});
