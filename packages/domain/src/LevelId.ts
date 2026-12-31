import * as Schema from "effect/Schema";

export const BUILT_IN_IDS = ["read", "ask", "colleague", "work", "full"] as const;
/** Of one that a person has made. */
export const MadeLevelId = Schema.String.check(Schema.isUUID()).pipe(Schema.brand("LevelId"));
/** Of any: some came with Loft. */
export const LevelId = Schema.Union([Schema.Literals(BUILT_IN_IDS), MadeLevelId]);
export type LevelId = typeof LevelId.Type;

/** What holds where nobody says one. */
export const USUAL_LEVEL = "work" satisfies LevelId;
