import * as Schema from "effect/Schema";

// In a module of its own, as the settings of a zone speak of equipment, and that is in zones.
export const ZoneId = Schema.String.pipe(Schema.brand("ZoneId"));
export type ZoneId = typeof ZoneId.Type;
