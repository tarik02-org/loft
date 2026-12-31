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

const declaredDimensions = (bytes: Uint8Array): { readonly width: number; readonly height: number } | undefined => {
  try {
    const { width, height } = imageSize(bytes);
    return { width, height };
  } catch {
    return undefined;
  }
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
    declared !== undefined &&
    (declared.width <= 0 ||
      declared.height <= 0 ||
      declared.width > MAX_IMAGE_DIMENSION ||
      declared.height > MAX_IMAGE_DIMENSION ||
      declared.width * declared.height > MAX_IMAGE_PIXELS)
  ) {
    return undefined;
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
        opened.size > MAX_IMAGE_SIZE ? Effect.succeed(undefined) : Stream.mkUint8Array(ByteSource.content(opened)),
      ),
      Effect.catchTag("NotFound", () => Effect.succeed(undefined)),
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
