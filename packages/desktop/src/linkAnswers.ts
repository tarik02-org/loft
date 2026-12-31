import { ComputerRules, ComputerTicket } from "@loft/domain/Computer";
import * as Schema from "effect/Schema";

// What Loft Link answers other programs, a line of JSON each: `Answer` in `crates/link/src/control.rs`. `crates/link/protocol` has an
// example of each, which the tests of both sides read.

export const LinkState = Schema.Struct({
  type: Schema.Literal("state"),
  /** What it speaks with Loft. */
  protocol: Schema.Int,
  server: Schema.String,
  name: Schema.String,
  key: Schema.String,
  link: Schema.Union([
    Schema.Struct({ state: Schema.Literal("pairing"), code: Schema.String }),
    Schema.Struct({ state: Schema.Literals(["away", "connected", "denied"]) }),
  ]),
  rules: ComputerRules,
  tickets: Schema.Array(ComputerTicket),
  running: Schema.Array(Schema.Struct({ command: Schema.String, thread: Schema.String })),
});
export type LinkState = typeof LinkState.Type;

export const LinkAnswer = Schema.Union([
  LinkState,
  /** The computer belongs to no Loft. */
  Schema.Struct({ type: Schema.Literal("none"), protocol: Schema.Int }),
  Schema.Struct({ type: Schema.Literal("done") }),
  /** Agents may read it now, and this is where it really is. */
  Schema.Struct({ type: Schema.Literal("given"), path: Schema.String }),
  /** What a person gets as they choose a folder: that, and what is closed in it at first. */
  Schema.Struct({ type: Schema.Literal("chosen"), folders: ComputerRules.fields.folders }),
  /** Nothing was done, as it would end so many commands. */
  Schema.Struct({ type: Schema.Literal("wouldEnd"), commands: Schema.Int }),
  /** Others could be on the way to that Loft. */
  Schema.Struct({ type: Schema.Literal("open"), words: Schema.String }),
  Schema.Struct({ type: Schema.Literal("problem"), words: Schema.String }),
]);
export type LinkAnswer = typeof LinkAnswer.Type;
