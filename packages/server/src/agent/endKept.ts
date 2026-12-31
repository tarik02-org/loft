import type { ToolCall } from "@loft/engine/Tool";
import { LONGEST_FOR_SCRIPT } from "@loft/engine/Tool";
import { HOME, MAX_FILE_SIZE } from "@loft/domain/WorkspaceFile";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Effect from "effect/Effect";

import { plainName, sizeOf } from "../files/keeping.ts";
import type { Keep } from "../files/keeping.ts";

/** Half of what a script can take, as signs take more in JSON. */
const FOR_SCRIPT = { characters: LONGEST_FOR_SCRIPT / 2, lines: Infinity };

/** What was printed, or the end of much, with where all of it is. A script gets more of it, as only what it returns is shown. */
export const endKept = Effect.fnUntraced(function* (
  text: string,
  { callId, inScript }: Pick<ToolCall, "callId" | "inScript">,
  keep: Keep,
) {
  const most = inScript ? FOR_SCRIPT : undefined;
  if (TerminalText.tail(text, "", most) === text) {
    return text;
  }
  const whole = new TextEncoder().encode(text);
  const kept = whole.subarray(-MAX_FILE_SIZE);
  const place = yield* keep(`${HOME}/output/${plainName(callId)}.txt`, kept);
  const what = kept.length === whole.length ? "All of it" : `The last ${sizeOf(kept)}`;
  return TerminalText.tail(text, `${what} is ${place}: search there instead of reading it whole`, most);
});
