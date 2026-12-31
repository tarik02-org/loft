import type { Stored } from "@loft/database/Store";
import { AttachmentId } from "@loft/domain/Attachment";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import { StoredFileId } from "./StoredFiles.ts";

export const UploadRow = Schema.Struct({
  /** Of the attachment that it will be. */
  id: AttachmentId,
  name: Schema.String,
  size: Schema.Finite,
  fileId: StoredFileId,
  /** All before it is there for good. */
  at: Schema.Finite,
  /** Of the whole parts, one after another. */
  hashes: Schema.Uint8Array,
  /** What there is of the next one, sealed. */
  rest: Schema.NullOr(Schema.Uint8Array),
});
export type UploadRow = typeof UploadRow.Type;

/**
 * The table `uploads`: files on their way here. Whoever writes says how far it was. If another server was faster, nothing
 * is written, and the answer is `false`.
 */
export class UploadStore extends Context.Service<
  UploadStore,
  {
    readonly all: Stored<ReadonlyArray<UploadRow>>;
    readonly get: (id: AttachmentId) => Stored<UploadRow | undefined>;
    readonly add: (upload: Pick<UploadRow, "id" | "name" | "size" | "fileId">) => Stored<void>;
    /** One more part is whole. */
    readonly advance: (
      id: AttachmentId,
      to: { readonly from: number; readonly at: number; readonly hash: Uint8Array },
    ) => Stored<boolean>;
    /** There is so much of the next part. */
    readonly hold: (
      id: AttachmentId,
      to: { readonly from: number; readonly at: number; readonly rest: Uint8Array },
    ) => Stored<boolean>;
    /** Makes it an attachment, for a message still to be sent. */
    readonly finish: (
      id: AttachmentId,
      to: { readonly from: number; readonly fileId: StoredFileId; readonly mimeType: string },
    ) => Stored<boolean>;
    readonly remove: (id: AttachmentId) => Stored<void>;
    /** Forgets those that nobody has gone on with for so long. */
    readonly removeLeft: (after: Duration.Duration) => Stored<void>;
  }
>()("@loft/server/files/UploadStore") {}
