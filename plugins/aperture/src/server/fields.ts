import * as Schema from "effect/Schema";

/** What a page has for a login; or once it was filled in, what has something now. */
export const FieldsSeen = Schema.Struct({
  url: Schema.String,
  title: Schema.String,
  username: Schema.Boolean,
  password: Schema.Boolean,
  /** The most characters that a new password may have, if it asks for one and says so. */
  longest: Schema.NullOr(Schema.Int),
  code: Schema.Boolean,
  /** What people call the fields that there are, for whatever they are. */
  fields: Schema.Array(Schema.String),
});
export type FieldsSeen = typeof FieldsSeen.Type;

export interface FieldsInput {
  /** Without it, the fields are only looked for. */
  readonly filling?: {
    /** Only a page of this origin gets anything. */
    readonly origin: string;
    readonly username: string;
    readonly password: string;
    /** What goes into the field for the password that there is, if the other one is new. */
    readonly before?: string;
    readonly code?: string;
  };
}
