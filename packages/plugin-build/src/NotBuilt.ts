import * as Schema from "effect/Schema";

/** Why a plugin could not be built, for its author. */
export class NotBuilt extends Schema.TaggedError<NotBuilt>()("NotBuilt", {
  detail: Schema.String,
  cause: Schema.optionalKey(Schema.Defect()),
}) {
  override get message(): string {
    return this.detail;
  }
}
