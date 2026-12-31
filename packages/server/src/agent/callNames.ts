import { CallId } from "@loft/domain/CallId";
import type { EngineSessionId } from "@loft/domain/Engine";
import type { EngineEvent, EngineLive, EngineSession } from "@loft/engine/Engine";
import type { Tool } from "@loft/engine/Tool";
import type * as Thread from "@loft/domain/Thread";

type Finish = NonNullable<EngineSession["finish"]>;

/**
 * Names for the calls of one session. Some models count their calls, so another session of the thread, as after an edit,
 * may use an ID again. What a call asked, started or saved is found by its ID: an answer that a person gave to the first
 * would be taken for the second.
 */
export interface CallNames {
  readonly tool: (tool: Tool) => Tool;
  readonly event: (event: EngineEvent) => EngineEvent;
  readonly live: (live: EngineLive) => EngineLive;
  /** Takes results by our names. */
  readonly finish: (finish: Finish) => Finish;
}

/** The first session of a thread keeps the engine's own IDs. */
export const ownNames: CallNames = {
  tool: (tool) => tool,
  event: (event) => event,
  live: (live) => live,
  finish: (finish) => finish,
};

export const makeCallNames = (sessionId: EngineSessionId): CallNames => {
  const mark = `~${sessionId.slice(0, 8)}`;
  // What Loft has kept comes back by the name that it has already.
  const named = (callId: CallId) => (callId.endsWith(mark) ? callId : CallId.make(`${callId}${mark}`));
  const content = (item: Thread.AssistantItem | Thread.ToolResultItem) =>
    item._tag === "Assistant"
      ? { ...item, toolCalls: item.toolCalls.map((call) => Object.assign({}, call, { callId: named(call.callId) })) }
      : {
          ...item,
          callId: named(item.callId),
        };
  return {
    tool: (tool) => ({
      ...tool,
      run: (input, call) =>
        // Those of scripts are Loft's own, made of the name of the script.
        tool.run(input, call.inScript ? call : { ...call, callId: named(call.callId) }),
    }),
    event: (event) => (event._tag === "Item" ? { ...event, content: content(event.content) } : event),
    live: ({ partial, tools, ...live }) => ({
      ...live,
      partial:
        partial === null
          ? null
          : { ...partial, toolCalls: partial.toolCalls.map((call) => ({ ...call, callId: named(call.callId) })) },
      tools: tools.map((tool) => Object.assign({}, tool, { callId: named(tool.callId) })),
    }),
    finish: (finish) => (results) =>
      finish(
        results.map((result) =>
          Object.assign({}, result, {
            callId: result.callId.endsWith(mark) ? CallId.make(result.callId.slice(0, -mark.length)) : result.callId,
          }),
        ),
      ),
  };
};
