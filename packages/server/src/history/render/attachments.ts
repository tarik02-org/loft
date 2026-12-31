import { Attachment } from "@loft/domain/Attachment";
import { tagged } from "@loft/domain/messageTags";
import * as Schema from "effect/Schema";

import { escaped } from "./outside.ts";
import type { ImageNumbers } from "./spokenOf.ts";

/** An attachment, and where the agent finds it among the project's files. */
const Placed = Schema.Struct({ ...Attachment.fields, path: Schema.String });
type Placed = typeof Placed.Type;
const Listed = Schema.Struct({
  number: Schema.optionalKey(Schema.Int),
  ...Placed.fields,
  shownAs: Schema.optionalKey(Schema.String),
});

const encodeList = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Listed)));

/** The files of a message as an agent reads of them, with their numbers if its text speaks of them by these. */
export const renderAttached = (
  attachments: ReadonlyArray<Placed>,
  numbers?: { readonly images: ImageNumbers },
): string =>
  tagged("attachments", [
    escaped(
      encodeList(
        attachments.map((one, index) => {
          const image = numbers?.images.get(one.id);
          return {
            ...(numbers === undefined ? {} : { number: index + 1 }),
            ...one,
            ...(image === undefined ? {} : { shownAs: `image ${image} of this message` }),
          };
        }),
      ),
    ),
  ]);
