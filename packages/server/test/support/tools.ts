import type * as Thread from "@loft/domain/Thread";
import * as Effect from "effect/Effect";

import { say } from "./loft/acting.ts";
import { call, resultOf } from "./plain.ts";

/** Has the agent of a thread call a tool, and answers with what came of it. */
export const use = Effect.fnUntraced(function* (
  id: Thread.ThreadId,
  tool: string,
  input: Readonly<Record<string, unknown>> = {},
) {
  // A call that never was is no refusal.
  const { text, isError, people } = yield* Effect.fromNullishOr(resultOf(yield* say(id, call(tool, input))));
  return { text, isError, people };
});

/** The same, where only the words of the answer are of interest. */
export const ask = (...of: Parameters<typeof use>) => Effect.map(use(...of), ({ text }) => text);

/**
 * What a tool answered. The demo model is told by a message what to call, in which nobody is to find the words of a
 * reason: so they are written there as JSON can be, without letters.
 */
export const askHidden = Effect.fnUntraced(function* (
  id: Thread.ThreadId,
  tool: string,
  input: Readonly<Record<string, unknown>>,
) {
  const json = JSON.stringify(input).replace(/[^\d\s"{}[\]:,\\]/gu, (sign) =>
    sign
      .split("")
      .map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, "0")}`)
      .join(""),
  );
  const result = resultOf(yield* say(id, `! ${tool} ${json}`));
  return result?.isError === false ? result.text : yield* Effect.die(new Error(result?.text ?? "It was not called"));
});
