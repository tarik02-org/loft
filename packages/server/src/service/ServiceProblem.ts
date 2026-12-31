import * as Schema from "effect/Schema";

/** Why Loft could not be installed, started or asked, in words for the person. */
export class ServiceProblem extends Schema.TaggedError<ServiceProblem>()("ServiceProblem", {
  /** The first line says what is wrong. */
  words: Schema.String,
  /** What to do about it at a terminal. */
  command: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return this.words;
  }
}
