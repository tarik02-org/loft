import { CallId } from "@loft/domain/CallId";
import * as Tool from "@loft/engine/Tool";
import type { JsonObject } from "@loft/mcp/McpContent";
import type { McpServedTool } from "@loft/mcp/McpServing";
import * as Effect from "effect/Effect";

import type { Outsider } from "../auth/Auth.ts";
import { makeActingTools } from "./actingTools.ts";
import { Outside } from "./Outside.ts";
import { makeReadingTools } from "./readingTools.ts";
import { makeWaitTool } from "./waitTool.ts";

/** As the protocol has it. */
const served = (tool: Tool.Tool): McpServedTool => ({
  name: tool.name,
  description: tool.description,
  inputSchema: tool.parameters,
  isReadOnly: tool.readOnly,
  run: (input: JsonObject) =>
    Effect.map(
      Tool.answerOf(tool, input, { callId: CallId.make(tool.name), resumes: () => false }),
      ({ output, isError }) => ({ text: output.text, isError }),
    ),
});

/**
 * What a program outside can do, by the names and as far as it fits by the words and the code of the tools that agents
 * have. It gets only those that a level of its access goes as far as somewhere.
 */
export const makeOutsideTools = Effect.fn("makeOutsideTools")(function* () {
  const readingTools = yield* makeReadingTools();
  const waitTool = yield* makeWaitTool();
  const actingTools = yield* makeActingTools();
  const { mayAct } = yield* Outside;

  return Effect.fnUntraced(function* (who: Outsider): Effect.fn.Return<ReadonlyArray<McpServedTool>> {
    const { tell, look, start, startProject, stop } = actingTools(who);
    const acting = (yield* mayAct(who)) ? [tell, look, start, startProject, stop] : [];
    return [...readingTools(who), waitTool(who), ...acting].map(served);
  });
});
