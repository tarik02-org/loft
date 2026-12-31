import type { ToolFacts } from "@loft/domain/ToolFacts";
import { ToolFailure } from "@loft/engine/Tool";
import type { ToolCall, Valued } from "@loft/engine/Tool";
import * as PlainText from "@loft/utils/PlainText";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

/** How a command came to its end by itself. */
export const CommandEnd = Schema.Struct({
  output: Schema.String.annotate({
    description: "What it printed. Of very much it is the end, which then says where all of it is",
  }),
  exitCode: Schema.Int,
  note: Schema.optionalKey(
    Schema.String.annotate({ description: "What else there is to know, such as that nothing it wrote is kept" }),
  ),
});
export type CommandEnd = typeof CommandEnd.Type & Pick<ToolFacts, "sgr">;

const partsOf = ({ output, exitCode, note }: CommandEnd) => {
  const printed = PlainText.isGarbled(output) ? "What it printed is not text" : output.trimEnd();
  const said = [...(printed === "" ? [] : [printed]), ...(exitCode === 0 ? [] : [`Exit code ${exitCode}`])];
  return {
    printed,
    words: [...(said.length === 0 ? ["(no output)"] : said), ...(note === undefined ? [] : [note])].join("\n\n"),
  };
};

/** The same in words, for an agent and for a person. */
export const commandWords = (end: CommandEnd): string => partsOf(end).words;

/**
 * What a command answers that has ended by itself. An agent reads it in words, and a code other than 0 as a failure. A
 * script gets the code, since it may mean no more than that `grep` found nothing.
 */
export const commandAnswer = (
  { sgr, ...end }: CommandEnd,
  { inScript }: Pick<ToolCall, "inScript">,
): Effect.Effect<Valued<CommandEnd>, ToolFailure> => {
  const { printed, words } = partsOf(end);
  const styles = sgr === undefined ? {} : { sgr };
  const facts = { ...styles, exitCode: end.exitCode, answer: { start: 0, end: printed.length } };
  return end.exitCode === 0 || inScript
    ? Effect.succeed({ value: end, text: words, ...facts })
    : Effect.fail(new ToolFailure({ message: words, ...facts }));
};
