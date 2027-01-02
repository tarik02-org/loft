import * as Schema from "effect/Schema";

export class InvalidPin extends Schema.TaggedError<InvalidPin>()("InvalidPin", { message: Schema.String }) {}
