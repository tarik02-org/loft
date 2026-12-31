import type { AttachmentId } from "@loft/domain/Attachment";
import type { NotFound } from "@loft/domain/error";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Stream from "effect/Stream";

import type { BlobProblem } from "@loft/plugin/server/StorageKinds";

/** There is more or less of it by now than who sends it knows. */
export class UploadMoved extends Schema.TaggedError<UploadMoved>()("UploadMoved", {}) {}

export interface Upload {
  readonly name: string;
  readonly size: number;
  /** How much of it is there for good. */
  readonly at: number;
}

/** Files that come to the server in as many requests as it takes, and are attachments with the same ID once whole. */
export class Uploads extends Context.Service<
  Uploads,
  {
    readonly begin: (id: AttachmentId, file: Pick<Upload, "name" | "size">) => Effect.Effect<void>;
    /** Also one that is whole. */
    readonly get: (id: AttachmentId) => Effect.Effect<Upload, NotFound>;
    /**
     * Stores what comes, which begins at `from`, and answers with how much there is then. What breaks off counts as far
     * as it came. After a whole part, less than another one may be left out, to be sent again: so parts and requests
     * meet once more.
     */
    readonly write: <E, R>(
      id: AttachmentId,
      from: number,
      content: Stream.Stream<Uint8Array, E, R>,
    ) => Effect.Effect<number, NotFound | UploadMoved | BlobProblem, R>;
    /** Forgets one that is not whole. */
    readonly remove: (id: AttachmentId) => Effect.Effect<void>;
  }
>()("@loft/server/files/Uploads") {}
