import * as Schema from "effect/Schema";

/**
 * The identity of what a request makes, which the app gives it: however often it is sent, it is made once. A script may
 * leave it out. In small letters, as the database writes it and is asked for it. Which requests have it says `sentAgain.ts`.
 */
export const NewId = Schema.String.check(Schema.isUUID(), Schema.isLowercased());
export const made = { newId: Schema.optionalKey(NewId) };
