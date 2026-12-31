import * as Schema from "effect/Schema";

/** How something does that Loft is connected with. What it `says` is for people, in a word or two. */
export const ConnectionState = Schema.Union([
  Schema.TaggedStruct("Well", {}),
  /** A person has turned it off, and it does nothing. */
  Schema.TaggedStruct("Off", {}),
  /** It goes on by itself in a moment: "Reconnecting". */
  Schema.TaggedStruct("Busy", { says: Schema.String }),
  /** It goes on by itself then, in milliseconds since the epoch: "Rate limit". */
  Schema.TaggedStruct("Waits", { says: Schema.String, until: Schema.Finite }),
  Schema.TaggedStruct("Broken", {
    says: Schema.String,
    /** All there is to say of it, where that is more. */
    why: Schema.NullOr(Schema.String),
    /** Whether it stays so until the person does something. */
    needsPerson: Schema.Boolean,
  }),
]);
export type ConnectionState = typeof ConnectionState.Type;

export const WELL: ConnectionState = { _tag: "Well" };
export const OFF: ConnectionStatus = { state: { _tag: "Off" }, facts: [] };
/** Of one whose sign-in is not good any more, or is not there. */
export const signInAgain = (why: string): ConnectionState => ({
  _tag: "Broken",
  says: "Sign in again",
  why,
  needsPerson: true,
});
export const needsPerson = (state: ConnectionState): boolean => state._tag === "Broken" && state.needsPerson;

/** Something to know of it. All times are in milliseconds since the epoch. */
export const ConnectionFact = Schema.Struct({
  name: Schema.String,
  value: Schema.Union([
    /** "Connected", and for how long it has been so where that is said. */
    Schema.TaggedStruct("Text", { text: Schema.String, since: Schema.NullOr(Schema.Finite) }),
    /** When something was, what that was if the name does not say it, and when it was over. */
    Schema.TaggedStruct("Time", {
      at: Schema.Finite,
      what: Schema.NullOr(Schema.String),
      until: Schema.NullOr(Schema.Finite),
    }),
    /** What is left of what there is at most, and when it is all there again. */
    Schema.TaggedStruct("Amount", {
      left: Schema.Finite,
      most: Schema.Finite,
      resetsAt: Schema.NullOr(Schema.Finite),
    }),
  ]),
});
export type ConnectionFact = typeof ConnectionFact.Type;

/** What the service of a connection knows of it. */
export const ConnectionStatus = Schema.Struct({ state: ConnectionState, facts: Schema.Array(ConnectionFact) });
export type ConnectionStatus = typeof ConnectionStatus.Type;
export const NOTHING_KNOWN: ConnectionStatus = { state: WELL, facts: [] };

/** Those of all connections of a plugin, by the keys of their rows in the settings. */
export const ConnectionStatuses = Schema.Array(Schema.Struct({ key: Schema.String, status: ConnectionStatus }));
export type ConnectionStatuses = typeof ConnectionStatuses.Type;
