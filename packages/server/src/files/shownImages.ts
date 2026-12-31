import { isShownToModels } from "@loft/domain/Attachment";
import type { Attachment, AttachmentId } from "@loft/domain/Attachment";
import type { Image } from "@loft/engine/Tool";
import * as ByteSource from "@loft/utils/ByteSource";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { Attachments } from "./Attachments.ts";

/** Those of the files that a model is shown, as it gets them. What is not kept any more is left out. */
export const shownImages = (
  attachments: Pick<Attachments["Service"], "open">,
  files: ReadonlyArray<Attachment>,
): Effect.Effect<ReadonlyArray<Image & { readonly id: AttachmentId }>> =>
  Effect.forEach(files.filter(isShownToModels), ({ id, mimeType }) =>
    attachments.open(id).pipe(
      Effect.flatMap((opened) => Stream.mkUint8Array(ByteSource.content(opened))),
      Effect.map((bytes) => [{ id, mimeType, bytes }]),
      Effect.catchTag("NotFound", () => Effect.succeed([])),
      Effect.orDie,
    ),
  ).pipe(Effect.map((all) => all.flat()));
