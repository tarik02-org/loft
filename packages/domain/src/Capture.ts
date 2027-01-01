import { compat } from "@loft/utils/Compat";
import * as Schema from "effect/Schema";

import { AttachmentId } from "./Attachment.ts";

/** The most characters of one that an agent is given with the message. */
export const MAX_CAPTURE_TEXT = 20_000;
export const MAX_CAPTURE_TITLE = 200;
const MAX_ADDRESS = 4000;
const MAX_ID = 200;

/**
 * What something was at one moment, such as a part of a page, sent with a message. All of it may be strangers' words, so
 * agents get it as data.
 */
export const Capture = Schema.Struct({
  /** By which the text of its message speaks of it. Older ones have none. */
  id: compat(
    {
      since: "2026-12-31",
      kind: "schema",
      description: "Captures in saved messages can lack IDs; the timeline and draft editor supply local keys",
      removeWhen: "All senders supply IDs and all retained message versions have them",
    },
    Schema.optionalKey(Schema.String),
  ),
  title: Schema.NonEmptyString,
  /** What it was taken from and can be looked at again, as a message has it: `[@Shop](loft:…)`. */
  source: Schema.NullOr(Schema.String),
  /** The address of the page it was taken from. */
  url: Schema.NullOr(Schema.String),
  text: Schema.String,
  /** Files that belong to it, such as a screenshot. */
  attachmentIds: Schema.Array(AttachmentId),
});
export type Capture = typeof Capture.Type;

/** One as it is sent. Kept ones may be longer, as hidden characters are written out in them. */
export const NewCapture = Capture.check(
  Schema.makeFilter(
    ({ id = "", title, source, url, text }) =>
      (id.length <= MAX_ID &&
        title.length <= MAX_CAPTURE_TITLE &&
        text.length <= MAX_CAPTURE_TEXT &&
        [source, url].every((address) => address === null || address.length <= MAX_ADDRESS)) ||
      "The capture is too long",
  ),
);
