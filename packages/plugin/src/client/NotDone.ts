import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** Why something is not done, in words for a person, where nothing else has failed: `Choose a project first`. */
export class NotDone extends Schema.TaggedError<NotDone>()("NotDone", { message: Schema.String }) {}
export const notDone = (message: string): Effect.Effect<never, NotDone> => Effect.fail(new NotDone({ message }));
