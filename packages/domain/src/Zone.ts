import * as Schema from "effect/Schema";

import { PlaceSettings, Settings } from "./Settings.ts";
import { ZoneId } from "./ZoneId.ts";

export { ZoneId };

/** An access boundary: a project has things of one zone only. With a single zone nobody needs to know of it. */
export const Zone = Schema.Struct({
  id: ZoneId,
  name: Schema.String,
  /** Whether a new project is in it where nothing says another one. Just one is. */
  isUsual: Schema.Boolean,
  settings: Settings,
});
export type Zone = typeof Zone.Type;

export const SaveZone = Schema.Struct({ name: Schema.NonEmptyString, settings: PlaceSettings });
export type SaveZone = typeof SaveZone.Type;
