import * as NodeHttpServer from "@effect/platform-node/NodeHttpServer";
import { makeStandIn as makeModel } from "@loft/plugin-claude/testing/standIn";
import type { StandInOptions } from "@loft/plugin-claude/testing/standIn";
import * as JsonText from "@loft/utils/JsonText";
import { createServer } from "@loft/utils/adapters/NodeHttp";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Sse from "effect/encoding/Sse";
import * as HttpClient from "effect/http/HttpClient";
import * as HttpClientRequest from "effect/http/HttpClientRequest";
import * as HttpServer from "effect/http/HttpServer";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";

import { FROM_LOFT } from "../server/largeImages.ts";
import { isOwn, OTHER_TOOLS, ownName } from "../server/updates.ts";

// Speaks as Gemini's API does, in front of the stand-in for a model that the Claude Agent has: it hands on what it is asked
// in the words of the other one, and the answer back. So a model does the same here as there.

const Part = Schema.Struct({
  text: Schema.optionalKey(Schema.String),
  inlineData: Schema.optionalKey(Schema.Json),
  functionCall: Schema.optionalKey(Schema.Struct({ name: Schema.String, args: Schema.optionalKey(Schema.Json) })),
  functionResponse: Schema.optionalKey(
    Schema.Struct({
      response: Schema.Struct({ output: Schema.optionalKey(Schema.Json), error: Schema.optionalKey(Schema.Json) }),
      parts: Schema.optionalKey(Schema.Array(Schema.Json)),
    }),
  ),
});
const Asked = Schema.Struct({
  contents: Schema.Array(
    Schema.Struct({ role: Schema.optionalKey(Schema.String), parts: Schema.optionalKey(Schema.Array(Part)) }),
  ),
  systemInstruction: Schema.optionalKey(Schema.Struct({ parts: Schema.Array(Part) })),
  tools: Schema.optionalKey(
    Schema.Array(
      Schema.Struct({ functionDeclarations: Schema.optionalKey(Schema.Array(Schema.Struct({ name: Schema.String }))) }),
    ),
  ),
  generationConfig: Schema.optionalKey(
    Schema.Struct({
      thinkingConfig: Schema.optionalKey(Schema.Struct({ thinkingLevel: Schema.optionalKey(Schema.String) })),
    }),
  ),
});
const decodeAsked = Schema.decodeUnknownEffect(Schema.fromJsonString(Asked));
const Said = Schema.fromJsonString(
  Schema.Struct({
    type: Schema.String,
    content_block: Schema.optionalKey(Schema.Struct({ type: Schema.String, name: Schema.optionalKey(Schema.String) })),
    delta: Schema.optionalKey(
      Schema.Struct({ text: Schema.optionalKey(Schema.String), partial_json: Schema.optionalKey(Schema.String) }),
    ),
    usage: Schema.optionalKey(Schema.Struct({ output_tokens: Schema.Finite })),
  }),
);
const decodeSaid = Schema.decodeUnknownEffect(Said);
const decodeInput = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));
const Refused = Schema.fromJsonString(Schema.Struct({ error: Schema.Struct({ message: Schema.String }) }));
const decodeRefused = Schema.decodeUnknownEffect(Refused);

/** What a person has said, without what the program puts around it. */
const SAID = /<USER_REQUEST>\n(?<said>.*?)\n<\/USER_REQUEST>/gs;
const saidIn = (text: string): ReadonlyArray<string> =>
  [...text.matchAll(SAID)]
    .map(({ groups }) => groups?.["said"] ?? "")
    // Loft's words are no wish of the person's: the model goes on with what it was at.
    .map((said) =>
      said
        .split("\n")
        .filter((line) => line !== OTHER_TOOLS && !line.startsWith(FROM_LOFT))
        .join("\n"),
    )
    .filter((said) => said.trim() !== "");
const TITLE = "conversation title generator";
const image = { type: "image" };
const textOf = (value: Schema.Json | undefined): string =>
  typeof value === "string" ? value : value === undefined ? "" : JsonText.of(value);

type Parts = ReadonlyArray<typeof Part.Type>;
const blocksIn = (parts: Parts) =>
  parts.flatMap(({ text, inlineData, functionResponse }): ReadonlyArray<Schema.Json> => {
    if (functionResponse !== undefined) {
      const { response, parts: images = [] } = functionResponse;
      const content = [{ type: "text", text: textOf(response.output ?? response.error) }, ...images.map(() => image)];
      return [{ type: "tool_result", content, ...(response.error === undefined ? {} : { is_error: true }) }];
    }
    return inlineData === undefined ? saidIn(text ?? "").map((said) => ({ type: "text", text: said })) : [image];
  });
/**
 * Without a call that failed just before there were other tools: whoever hears that they have changed tries it again. The
 * program asks once more before Loft can stop it, and the stand-in may be quick enough to call what is not there yet.
 */
const triedAgain = (contents: typeof Asked.Type.contents) => {
  const hasFailed = (at: number) =>
    contents[at]?.parts?.some(({ functionResponse }) => functionResponse?.response.error !== undefined) === true;
  const left = new Set(
    contents.flatMap(({ parts = [] }, at) => {
      const failed = hasFailed(at) ? at : at - 1;
      return parts.some(({ text }) => text?.includes(OTHER_TOOLS)) && hasFailed(failed) ? [failed - 1, failed] : [];
    }),
  );
  return contents.filter((_, at) => !left.has(at));
};
const messagesIn = ({ contents }: typeof Asked.Type) =>
  triedAgain(contents).flatMap(({ role, parts = [] }) => {
    const isModel = role === "model" && !parts.some(({ functionResponse }) => functionResponse !== undefined);
    const content = isModel ? parts.map(({ text = "" }) => ({ type: "text", text })) : blocksIn(parts);
    return content.length === 0 ? [] : [{ role: isModel ? "assistant" : "user", content }];
  });

const encoder = new TextEncoder();
const INPUT = 100;
const piece = (answer: Schema.JsonObject): Uint8Array => encoder.encode(`data: ${JsonText.of(answer)}\n\n`);
const saying = (...parts: ReadonlyArray<Schema.Json>) =>
  piece({ candidates: [{ content: { role: "model", parts: [...parts] }, index: 0 }] });
const ending = (output: number, ...parts: ReadonlyArray<Schema.Json>) =>
  piece({
    candidates: [{ content: { role: "model", parts: [...parts] }, index: 0, finishReason: "STOP" }],
    usageMetadata: { promptTokenCount: INPUT, candidatesTokenCount: output, totalTokenCount: INPUT + output },
  });

const STATUS: Readonly<Record<number, string>> = {
  400: "INVALID_ARGUMENT",
  401: "UNAUTHENTICATED",
  429: "RESOURCE_EXHAUSTED",
  503: "UNAVAILABLE",
};

export const makeStandIn = Effect.fnUntraced(function* (options: StandInOptions) {
  const model = yield* makeModel(options);
  const http = yield* HttpClient.HttpClient;
  /** How often it was asked for a title. */
  const titles = { count: 0 };

  const answer = Effect.gen(function* () {
    const request = yield* HttpServerRequest.HttpServerRequest;
    const asked = yield* decodeAsked(yield* request.text);
    const system = (asked.systemInstruction?.parts ?? []).map(({ text = "" }) => text).join("\n");
    if (system.includes(TITLE)) {
      titles.count += 1;
      const whole = ending(1, { text: "Fruit" });
      return HttpServerResponse.stream(Stream.make(whole), { contentType: "text/event-stream" });
    }
    const names = (asked.tools ?? []).flatMap(({ functionDeclarations = [] }) =>
      functionDeclarations.map(({ name }) => name),
    );
    const said = yield* http.execute(
      HttpClientRequest.post(`${model.url}/v1/messages`).pipe(
        HttpClientRequest.bodyJsonUnsafe({
          model: /models\/(?<name>[^:]+):/.exec(request.url)?.groups?.["name"] ?? "",
          system,
          output_config: { effort: asked.generationConfig?.thinkingConfig?.thinkingLevel?.toLowerCase() ?? "" },
          // By the names that the other one knows Loft's tools by.
          tools: names.map((name) => ({ name: isOwn(name) ? `loft_${ownName(name)}` : name })),
          messages: messagesIn(asked),
        }),
      ),
    );
    if (said.status !== 200) {
      const { error } = yield* decodeRefused(yield* said.text);
      const seconds = said.headers["retry-after"];
      const details =
        seconds === undefined
          ? []
          : [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: `${seconds}s` }];
      const refused = { code: said.status, message: error.message, status: STATUS[said.status] ?? "UNKNOWN", details };
      return HttpServerResponse.jsonUnsafe({ error: refused }, { status: said.status });
    }
    let call: { readonly name: string; input: string } | undefined;
    let output = 0;
    const events = said.stream.pipe(
      Stream.decodeText(),
      Stream.pipeThroughChannel(Sse.decode()),
      Stream.mapEffect(({ data }) => decodeSaid(data)),
      Stream.mapEffect(
        Effect.fnUntraced(function* ({ type, content_block: block, delta, usage }) {
          output = usage?.output_tokens ?? output;
          if (block?.type === "tool_use") {
            call = { name: block.name ?? "", input: "" };
          }
          if (call !== undefined && delta?.partial_json !== undefined) {
            call.input += delta.partial_json;
          }
          if (type === "content_block_stop" && call !== undefined) {
            const { name, input } = call;
            call = undefined;
            const given = names.find((one) => isOwn(one) && `loft_${ownName(one)}` === name) ?? name;
            const args = { ...(isOwn(given) ? { toolSummary: "As I was told" } : {}), ...(yield* decodeInput(input)) };
            return [saying({ functionCall: { name: given, args } })];
          }
          if (type === "message_stop") {
            return [ending(output)];
          }
          return delta?.text === undefined ? [] : [saying({ text: delta.text })];
        }),
      ),
      Stream.flatMap(Stream.fromIterable),
    );
    return HttpServerResponse.stream(events, { contentType: "text/event-stream" });
  });

  const server = createServer();
  const { address, serve } = yield* NodeHttpServer.make(() => server, {
    port: 0,
    host: "127.0.0.1",
    disablePreemptiveShutdown: true,
  });
  yield* serve(answer);
  yield* Effect.addFinalizer(() =>
    Effect.sync(() => {
      server.close();
      server.closeAllConnections();
    }),
  );
  return { ...model, titles, url: HttpServer.formatAddress(address) };
}, Effect.orDie);
export type StandIn = Effect.Success<ReturnType<typeof makeStandIn>>;
