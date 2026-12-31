import type { ImageType } from "@loft/domain/Attachment";
import { imageSize } from "image-size";

const TYPES: ReadonlyMap<string | undefined, ImageType> = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["webp", "image/webp"],
]);

/** What the bytes of a picture are, whatever its name says; nothing if they are none that services take and give. */
export const lookAtPicture = (
  bytes: Uint8Array,
): { readonly mimeType: ImageType; readonly width: number; readonly height: number } | undefined => {
  try {
    const { type, width, height } = imageSize(bytes);
    const mimeType = TYPES.get(type);
    return mimeType === undefined ? undefined : { mimeType, width, height };
  } catch {
    // It has no other way to say that it does not know them.
    return undefined;
  }
};
