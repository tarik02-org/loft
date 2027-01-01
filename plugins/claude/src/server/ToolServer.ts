import { CallId } from "@loft/domain/CallId";
import type { McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import type { Answered, Tool } from "@loft/engine/Tool";
import { makeNews } from "@loft/plugin/server/toolsInTime";
import { Server } from "@modelcontextprotocol/server";
import type { CallToolResult } from "@modelcontextprotocol/server";
import * as Base64 from "effect/encoding/Base64";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { SERVER, TIME_FOR_CALLS } from "./isolation.ts";

export interface Call {
  readonly callId: CallId;
  readonly name: string;
  readonly input: unknown;
  /** The program wants no answer any more. */
  readonly signal: AbortSignal;
}

export interface ToolServer {
  readonly config: McpSdkServerConfigWithInstance;
  /** There are other tools now: has the program ask for them. No call is answered before it did. */
  readonly change: Effect.Effect<void>;
}

/** Longer failures are cut to this by the program, whatever a tool says of itself. */
const LONGEST_FAILURE = 10_000;

/**
 * In characters. An answer that is longer is put into a file by the program, and the model reads only how it begins. It
 * counts all blocks of an answer together, so also what we put before a long failure, and does not say whether a line
 * end or a quote counts twice, as in JSON. So this is not `LONGEST_OUTPUT`, to which Loft has cut the answer already, but
 * the most that the program takes, which leaves room for both.
 */
const LONGEST_ANSWER = 500_000;

const CallMeta = Schema.Struct({ "claudecode/toolUseId": Schema.String });
const decodeMeta = Schema.decodeUnknownOption(CallMeta);
const isSchema = Schema.is(
  Schema.StructWithRest(Schema.Struct({ type: Schema.Literal("object") }), [
    Schema.Record(Schema.String, Schema.Unknown),
  ]),
);

const resultOf = ({ output: { text, images = [], endsTurn }, isError }: Answered): CallToolResult => {
  const isLong = isError && text.length > LONGEST_FAILURE;
  return {
    content: [
      ...(isLong ? [{ type: "text" as const, text: "The call failed:" }] : []),
      ...(text === "" ? [] : [{ type: "text" as const, text }]),
      ...images.map(({ mimeType, bytes }) => ({ type: "image" as const, mimeType, data: Base64.encode(bytes) })),
    ],
    ...(isError && !isLong ? { isError } : {}),
    ...(endsTurn === true ? { _meta: { "claude/endTurn": true } } : {}),
  };
};

/** Nobody could tell what it is an answer to, and it would wait to hear that the agent makes this call. */
const NAMELESS: Answered = {
  output: { text: "This was not run: the program did not say which call it is." },
  isError: true,
};

/** Loft's tools as the program knows tools: a server of MCP in this process, which it asks over its own pipes. */
export const makeToolServer = Effect.fnUntraced(function* ({
  tools,
  call,
}: {
  readonly tools: () => ReadonlyArray<Tool>;
  readonly call: (call: Call) => Effect.Effect<Answered>;
}): Effect.fn.Return<ToolServer> {
  const run = Effect.runPromiseWith(yield* Effect.context());
  const server = new Server({ name: SERVER, version: "1" }, { capabilities: { tools: { listChanged: true } } });
  // BOUNDARY: A missed notice leaves the waiter to time out; the next tools/list still reads the current tools.
  const news = makeNews("Claude Agent", Effect.ignore(Effect.tryPromise(() => server.sendToolListChanged())));
  server.setRequestHandler("tools/list", () => {
    // It has them before all that it is told later, so also before an answer.
    news.given()();
    return {
      tools: tools().map(({ name, description, parameters, readOnly }) => ({
        name,
        description,
        inputSchema: isSchema(parameters) ? parameters : { type: "object" as const },
        // It runs those beside each other that only look, and the rest one after another.
        annotations: { readOnlyHint: readOnly },
        _meta: { "anthropic/maxResultSizeChars": LONGEST_ANSWER },
      })),
    };
  });
  server.setRequestHandler("tools/call", ({ params }, { mcpReq }) => {
    const { name, arguments: input = {} } = params;
    return run(
      Option.match(decodeMeta(mcpReq._meta), {
        onNone: () =>
          Effect.as(
            Effect.logError("The program calls a tool and does not say which call it is", { tool: name }),
            NAMELESS,
          ),
        onSome: ({ "claudecode/toolUseId": callId }) =>
          call({ callId: CallId.make(callId), name, input, signal: mcpReq.signal }),
      }).pipe(
        // The next step begins with this answer, and has to know what the call has brought.
        Effect.tap(() => news.current),
        Effect.map(resultOf),
      ),
    );
  });
  return {
    config: { type: "sdk", name: SERVER, instance: server, timeout: TIME_FOR_CALLS },
    change: news.change,
  };
});
