import { throughOutages } from "@loft/database/statements";
import { hideEvident } from "@loft/domain/evidentSecret";
import { cutTo, factsOf } from "@loft/domain/ToolFacts";
import * as Tool from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Effect from "effect/Effect";

/** A call that may run again after a restart may do so after an outage too, and finds what it did before. */
export const outlasting = (tool: Tool.Tool): Tool.Tool =>
  tool.resumable ? { ...tool, run: (input, call) => throughOutages(tool.run(input, call)) } : tool;

/** Tells what a call asks or runs, however deep it is, whether an end of it is one for good. */
export const knowing = (tool: Tool.Tool): Tool.Tool => ({
  ...tool,
  run: (input, call) => Effect.provideService(tool.run(input, call), Tool.CallResumes, call.resumes),
});

const cutOf = (shown: number, all: number) =>
  `\n\n[Only the beginning is shown: ${shown} of ${all} characters. In a script, the same call answers with all of it]`;

/** What is behind the answer stays, as it is said to the agent: how a command ended, or how to read on. */
const cut = ({ text, images, ...facts }: Tool.ToolOutput): Tool.ToolOutput => {
  const behind = facts.answer === undefined ? "" : text.slice(facts.answer.end);
  const said = behind.length < Tool.LONGEST_OUTPUT / 2 ? behind : "";
  const whole = text.slice(0, text.length - said.length);
  const room = Tool.LONGEST_OUTPUT - cutOf(whole.length, whole.length).length - said.length;
  const kept = Excerpt.clip(whole, room);
  return {
    ...cutTo(facts, kept.length),
    ...(images === undefined ? {} : { images }),
    text: `${kept}${cutOf(kept.length, whole.length)}${said}`,
  };
};

const forAgent = (output: Tool.ToolOutput, hide: (text: string) => string, reveal = false): Tool.ToolOutput => {
  const { text, answer } = output;
  const shown = reveal ? text : hide(text);
  if (shown === text) {
    return shown.length > Tool.LONGEST_OUTPUT ? cut(output) : output;
  }
  const offset = (at: number) => Math.min(shown.length, hide(text.slice(0, at)).length);
  const { sgr, ...rest } = output;
  const masked = {
    ...rest,
    ...(shown.length === text.length && sgr !== undefined ? { sgr } : {}),
    text: shown,
    ...(answer === undefined ? {} : { answer: { start: offset(answer.start), end: offset(answer.end) } }),
  };
  return shown.length > Tool.LONGEST_OUTPUT ? cut(masked) : masked;
};

/** Engines count on it that no answer is longer than this. A script takes all of it, as only what it returns is shown. */
export const limited = (tool: Tool.Tool, hide = hideEvident): Tool.Tool => ({
  ...tool,
  run: (input, call) =>
    call.inScript
      ? tool.run(input, call)
      : tool.run(input, call).pipe(
          Effect.map((said) => {
            const output = Tool.outputOf(said);
            const shown = forAgent(output, hide, tool.name === "reveal_credential");
            return shown === output ? said : shown;
          }),
          Effect.catchTag("ToolFailure", (failure) => {
            const output = Tool.outputOf(failure);
            const shown = forAgent(output, hide);
            return shown === output ? failure : new Tool.ToolFailure({ message: shown.text, ...factsOf(shown) });
          }),
        ),
});
