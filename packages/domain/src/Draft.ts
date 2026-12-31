import * as Schema from "effect/Schema";

import { NewId } from "./newId.ts";
import { PLUGIN_ID } from "./limits.ts";
import { MAX_SAVED, SaidAt, SaveViewValue } from "./View.ts";

/** What a draft is of: a new thread, or something else that is filled in, for a plugin's own with its ID before it. */
export const DraftKind = Schema.String.check(Schema.isPattern(new RegExp(`^(?:${PLUGIN_ID}/)?[a-zA-Z]{1,30}$`))).pipe(
  Schema.brand("DraftKind"),
);
export type DraftKind = typeof DraftKind.Type;

/** The app gives it, before the server has heard of the draft. */
export const DraftId = NewId.pipe(Schema.brand("DraftId"));
export type DraftId = typeof DraftId.Type;

/** One of the two values of a draft. What they mean only the app knows. */
export const DraftValue = Schema.Struct({
  id: DraftId,
  kind: DraftKind,
  /** Whether it is the list of what was written of the same draft elsewhere, as `Others` has it, and not the draft. */
  isOthers: Schema.Boolean,
  /** JSON as text; `null` for one that is not there, as it was sent or removed. */
  value: Schema.NullOr(Schema.String),
});
export type DraftValue = typeof DraftValue.Type;

const { value, known } = SaveViewValue.fields;
/** `known` is that of `SaveViewValue`. */
export const SaveDraftValue = Schema.Struct({ ...DraftValue.fields, value, known });
export type SaveDraftValue = typeof SaveDraftValue.Type;
export const SaveDraftValues = Schema.Array(SaveDraftValue).check(Schema.isMaxLength(MAX_SAVED));

/** All values there are, or those that another page has changed. */
export const DraftNews = Schema.Struct({ isAll: Schema.Boolean, at: SaidAt, values: Schema.Array(DraftValue) });
export type DraftNews = typeof DraftNews.Type;
/** As `ViewsSaved`. */
export const DraftsSaved = Schema.Struct({ at: SaidAt, otherwise: Schema.Array(DraftValue) });
export type DraftsSaved = typeof DraftsSaved.Type;
