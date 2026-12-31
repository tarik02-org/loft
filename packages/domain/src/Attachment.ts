import * as Schema from "effect/Schema";

import { EnvironmentId } from "./Environment.ts";

export const AttachmentId = Schema.String.pipe(Schema.brand("AttachmentId"));
export type AttachmentId = typeof AttachmentId.Type;

/**
 * A file in a conversation: one that the server keeps, or a link to one in an environment. The conversation says the
 * same of both, as a link can become a copy: `AttachmentNow` tells them apart.
 */
export const Attachment = Schema.Struct({
  id: AttachmentId,
  name: Schema.String,
  mimeType: Schema.String,
  size: Schema.Int,
});
export type Attachment = typeof Attachment.Type;

/** Images that browsers and models both show. */
export const ImageType = Schema.Literals(["image/png", "image/jpeg", "image/gif", "image/webp"]);
export type ImageType = typeof ImageType.Type;
/** The same by how the names of files end. */
export const IMAGE_TYPES: ReadonlyMap<string, ImageType> = new Map([
  ["png", "image/png"],
  ["jpg", "image/jpeg"],
  ["jpeg", "image/jpeg"],
  ["gif", "image/gif"],
  ["webp", "image/webp"],
]);
const BEGINS: ReadonlyArray<readonly [ImageType, (text: string) => boolean]> = [
  ["image/png", (text) => text.startsWith("\u0089PNG\r\n")],
  ["image/jpeg", (text) => text.startsWith("\u00FF\u00D8\u00FF")],
  ["image/gif", (text) => text.startsWith("GIF8")],
  ["image/webp", (text) => text.startsWith("RIFF") && text.startsWith("WEBP", 8)],
];
/** As many bytes tell which one it is. */
export const IMAGE_BEGIN = 12;
/** By how it begins: what it is called or stored as may be anything. */
export const imageTypeOf = (bytes: Uint8Array): ImageType | undefined => {
  const begin = String.fromCharCode(...bytes.subarray(0, IMAGE_BEGIN));
  return BEGINS.find(([, isIt]) => isIt(begin))?.[0];
};
const isImageType = Schema.is(ImageType);
export const isImage = <File extends Pick<Attachment, "mimeType">>(
  file: File,
): file is File & { readonly mimeType: ImageType } => isImageType(file.mimeType);

export const MAX_SIZE = 2 * 1024 * 1024 * 1024;

/** The largest image that a model is shown with its message. A larger one is a file like others to it. */
export const MAX_IMAGE_SIZE = 50 * 1024 * 1024;
export const isShownToModels = <File extends Pick<Attachment, "mimeType" | "size">>(
  file: File,
): file is File & { readonly mimeType: ImageType } => isImage(file) && file.size <= MAX_IMAGE_SIZE;

/** Where the file is that a link leads to: an attachment that was not copied. */
export const FileLink = Schema.Struct({
  /** None once the environment is removed. */
  environmentId: Schema.NullOr(EnvironmentId),
  /** What it is called, or was. */
  environment: Schema.String,
  /** The full path there. */
  path: Schema.String,
});
export type FileLink = typeof FileLink.Type;

/**
 * - `Here`: it can be opened, and is what was shown.
 * - `Changed`: a link leads to something else than what was shown, which can be opened.
 * - `Asleep`: its environment sleeps, which looking does not change.
 * - `Away`: its environment cannot be reached, or does not let the file be read.
 * - `Gone`: a copy that was older than files are kept, or a link to what is not there any more.
 */
export const AttachmentState = Schema.Literals(["Here", "Changed", "Asleep", "Away", "Gone"]);
export type AttachmentState = typeof AttachmentState.Type;

/** What there is of an attachment now. The conversation has what it was when it came. */
export const AttachmentNow = Schema.Struct({
  id: AttachmentId,
  state: AttachmentState,
  size: Schema.Finite,
  /** None for a copy. */
  link: Schema.NullOr(FileLink),
  /** Where a copy is among the files of its project. None for a link, and before its message is sent. */
  path: Schema.NullOr(Schema.String),
});
export type AttachmentNow = typeof AttachmentNow.Type;
