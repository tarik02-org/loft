import * as Schema from "effect/Schema";

// What the program of a server that somebody has on their own computer answers other programs, as the desktop app: a line
// of JSON each, for `loft service … --json`.

export const LocalServerStep = Schema.Literals([
  /** The program is put into its place. */
  "copying",
  "starting",
  /** A newer version takes the place of the one that runs. */
  "updating",
]);
export type LocalServerStep = typeof LocalServerStep.Type;

export const LocalServerState = Schema.Struct({
  type: Schema.Literal("state"),
  state: Schema.Literals([
    "none",
    /** By a person, until they start it again. */
    "stopped",
    "starting",
    "running",
    /** It is to run, and does not. */
    "failing",
  ]),
  /** The one that runs. */
  version: Schema.NullOr(Schema.String),
  /** Where the app is; none if nothing is installed. */
  address: Schema.NullOr(Schema.String),
  /** The file with what it says. */
  log: Schema.String,
  /** The folder with all that it keeps. */
  data: Schema.String,
  /** What a person should know, also while it runs. */
  problem: Schema.NullOr(Schema.String),
});
export type LocalServerState = typeof LocalServerState.Type;

export const LocalServerAnswer = Schema.Union([
  Schema.Struct({ type: Schema.Literal("step"), step: LocalServerStep }),
  LocalServerState,
  /** With this, whoever can read the person's files is signed in as them, once and within a minute. */
  Schema.Struct({
    type: Schema.Literal("signIn"),
    address: Schema.String,
    /** By which the server is known, over TLS: `ownTls.ts`. */
    pin: Schema.String,
    secret: Schema.String,
  }),
  Schema.Struct({ type: Schema.Literal("done") }),
  Schema.Struct({ type: Schema.Literal("problem"), words: Schema.String }),
]);
export type LocalServerAnswer = typeof LocalServerAnswer.Type;
