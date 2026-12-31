import * as Schema from "effect/Schema";

export const CraftId = Schema.String.pipe(Schema.brand("CraftId"));
export type CraftId = typeof CraftId.Type;
