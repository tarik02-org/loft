import * as JsonText from "@loft/utils/JsonText";
import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";

import { MODELS, PROJECTS } from "./Story.ts";
import type { Step } from "./Story.ts";

const Body = Schema.Struct({
  model: Schema.String,
  tools: Schema.optionalKey(Schema.Array(Schema.Json)),
  messages: Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.optionalKey(Schema.Json) })),
});
const decodeBody = Schema.decodeUnknownEffect(Body);

const PORT = 8080;
export const MODELS_AT = `http://127.0.0.1:${PORT}/v1`;

const THREADS = PROJECTS.flatMap(({ threads }) => threads);
/** What it says where nobody has written down more. */
const NOTHING: Step = { says: "All is well.", seconds: 1 };

const written = (model: string, { says, calls = [] }: Step, turn: number) => {
  const chunk = { id: `answer-${turn}`, object: "chat.completion.chunk", created: 1, model };
  const delta = {
    role: "assistant",
    ...(says === undefined ? {} : { content: says }),
    ...(calls.length === 0
      ? {}
      : {
          tool_calls: calls.map(({ name, input }, index) => ({
            index,
            id: `call-${turn}-${index}`,
            type: "function",
            function: { name, arguments: JsonText.of(input) },
          })),
        }),
  };
  const usage = { prompt_tokens: 18_400 + 900 * turn, completion_tokens: 240, total_tokens: 18_640 + 900 * turn };
  return [
    { ...chunk, choices: [{ index: 0, delta, finish_reason: null }] },
    { ...chunk, choices: [{ index: 0, delta: {}, finish_reason: calls.length === 0 ? "stop" : "tool_calls" }] },
    { ...chunk, choices: [], usage },
  ]
    .map((one) => `data: ${JsonText.of(one)}\n\n`)
    .concat("data: [DONE]\n\n")
    .join("");
};

/** Stands in for a service with models: each says what `Story.ts` has for it, after the time that this takes. */
export const serveModel = Effect.fnUntraced(function* (passes: (seconds: number) => Effect.Effect<void>) {
  /** The server ends only after its last answer, and one of them is not to come before that. */
  const over = yield* Deferred.make<void>();
  yield* HttpServer.serve(
    Effect.gen(function* () {
      const request = yield* HttpServerRequest.HttpServerRequest;
      if (request.method === "GET") {
        const data = MODELS.map(({ id }) => ({ id, object: "model" }));
        return HttpServerResponse.jsonUnsafe({ object: "list", data });
      }
      const { model, messages, tools = [] } = yield* Effect.flatMap(request.json, decodeBody);
      const thread = THREADS.find(({ asked }) =>
        messages.some(({ content }) => JsonText.of(content ?? "").includes(JsonText.of(asked).slice(1, -1))),
      );
      const turn = messages.filter(({ role }) => role === "assistant").length;
      const isAgent = tools.length > 0;
      const beside = JsonText.of(messages).includes("a title, by which") ? thread?.title : thread?.next;
      const step = isAgent ? (thread?.steps[turn] ?? NOTHING) : { says: beside ?? "", seconds: 0 };
      yield* Effect.logInfo(
        `${model} is at step ${turn} of ${thread?.title ?? "nothing"}${isAgent ? "" : ", beside it"}`,
      );
      yield* passes(step.seconds);
      if (isAgent && thread?.ends === "working" && step.says === undefined && step.calls === undefined) {
        yield* Deferred.await(over);
      }
      return HttpServerResponse.text(written(model, step, turn), { contentType: "text/event-stream" });
    }),
  ).pipe(Layer.provide(NodeHttpServer.layer(createServer, { port: PORT, host: "127.0.0.1" })), Layer.build);
  yield* Effect.addFinalizer(() => Deferred.succeed(over, undefined));
});
