import * as Schema from "effect/Schema";

/**
 * Whose word stands behind something that is to be done later: programs outside that have a hand in it, or `null` where
 * only the person has. Agents then go only as far as those programs may: `docs/internals/access.md`.
 *
 * Loft says it, of a call (`Work`) and of a request (`Asker`), and is told it again when the work begins
 * (`Work`). In between a plugin keeps it beside what it is about, and reads nothing out of it. In a column of `jsonb`
 * it is written as `${standing}::text::jsonb`, and read as `standing::text`.
 */
export const Standing = Schema.NullOr(Schema.String.pipe(Schema.brand("Standing")));
export type Standing = typeof Standing.Type;
