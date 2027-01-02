import * as Schema from "effect/Schema";

import { Attachment } from "./Attachment.ts";
import { ItemPlace } from "./Search.ts";

/** A picture or a video in a thread, and where that shows it. */
export const ShownFile = Schema.Struct({ place: ItemPlace, file: Attachment });
export type ShownFile = typeof ShownFile.Type;
