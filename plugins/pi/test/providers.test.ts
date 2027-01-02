import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai/providers/faux";
import { ModelId, NOTHING_KNOWN } from "@loft/domain/Model";
import type { ModelFacts } from "@loft/domain/Model";
import type { Protocol } from "@loft/domain/Provider";
import { LeaseLost } from "@loft/engine/Engine";
import type { EngineQuestion, SessionSettings, Sink, Used } from "@loft/engine/Engine";
import { begin, makeKept, settingsFor } from "@loft/engine/testing/kit";
import { KEY, serveModelApis } from "@loft/engine/testing/modelApis";
import { Models as OfferedModels } from "@loft/plugin/server/Models";
import type { ProvidedModel } from "@loft/plugin/server/Models";
import * as JsonText from "@loft/utils/JsonText";
import { waitFor } from "@loft/domain/testing/waiting";
import { ThreadId } from "@loft/domain/Thread";
import { expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";

import { Models } from "../src/server/models/Models.ts";
import { ModelsLive } from "../src/server/models/ModelsLive.ts";
import { makePiEngine } from "../src/server/plugin.ts";
import { storagesTest } from "../src/server/storage/StoragesTest.ts";

// How Pi asks the services of a person, which are a stand-in on this machine.

const PATHS = {
  "anthropic-messages": "",
  "openai-responses": "/v1",
  "openai-completions": "/v1",
  google: "/v1beta",
} as const;
/** One that Pi knows how to have kept. */
const KNOWN = "claude-opus-5-6";
const PROTOCOLS = ["anthropic-messages", "openai-responses", "openai-completions", "google"] as const;

/** Pi with a service that has a model for each protocol, by its name, of which so much is known. */
const begun = Effect.fnUntraced(function* (facts: Partial<ModelFacts> = {}) {
  const apis = yield* serveModelApis;
  const models = PROTOCOLS.map((protocol): ProvidedModel => ({
    ...NOTHING_KNOWN,
    ...facts,
    id: `m-${protocol}`,
    name: protocol,
    protocol,
    baseUrl: `${apis.url}${PATHS[protocol]}`,
  }));
  const known = {
    ...NOTHING_KNOWN,
    id: KNOWN,
    name: KNOWN,
    protocol: "anthropic-messages",
    baseUrl: apis.url,
  } as const;
  const provider = { name: "pier", key: Redacted.make(KEY), headers: {}, models: [...models, known] };
  const around = Layer.merge(
    storagesTest(),
    ModelsLive.pipe(Layer.provide(Layer.mock(OfferedModels, { providers: Effect.succeed([provider]) }))),
  );
  const engine = yield* Effect.provide(makePiEngine(), around);
  /** A session with one of them, and what became of each message in it. */
  const talk = Effect.fnUntraced(function* (
    protocol: Protocol,
    more: Partial<SessionSettings> = {},
    guard: Sink["inTransaction"]["guard"] = Effect.void,
    retry: Pick<Sink, "waitToRetry"> = {},
  ) {
    const kept = makeKept();
    const { window, longestInput, longestAnswer, price } = { ...NOTHING_KNOWN, ...facts };
    const { say, session, submit } = yield* begin(engine, kept, {
      sink: { ...kept.sink, ...retry, inTransaction: { ...kept.sink.inTransaction, guard } },
      settings: {
        model: { id: ModelId.make(`pier/m-${protocol}`), window, longestInput, longestAnswer, price },
        effort: null,
        compactAt: null,
        maxSteps: null,
        options: {},
        instructions: "<instructions>",
        ...more,
      },
    });
    const last = () => {
      const content = kept.items().at(-1);
      return content?._tag === "Assistant" ? content : undefined;
    };
    return { kept, last, say, session, submit };
  });
  /** One question beside all sessions. */
  const ask = (protocol: Protocol, more: Partial<EngineQuestion> = {}) =>
    Effect.flatMap(Effect.fromNullishOr(engine.ask), (asks) =>
      asks({
        model: { ...NOTHING_KNOWN, id: ModelId.make(`pier/m-${protocol}`) },
        effort: null,
        options: {},
        instructions: "<instructions>",
        text: "hello",
        ...more,
      }),
    );
  return { apis, ask, talk };
});

it.live("speaks to each model in its protocol, with the key where that has it", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const said = yield* Effect.forEach(PROTOCOLS, (protocol) =>
      Effect.gen(function* () {
        const { last, say } = yield* talk(protocol);
        yield* say("hello");
        return last()?.text;
      }),
    );
    expect(said).toEqual(["Yes.", "Yes.", "Yes.", "Yes."]);
    expect(apis.asked.map(({ protocol, model }) => [protocol, model])).toEqual(
      PROTOCOLS.map((protocol) => [protocol, `m-${protocol}`]),
    );
  }),
);

it.live("asks with what is set for it, in every protocol", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun({ longestAnswer: 5000 });
    yield* Effect.forEach(PROTOCOLS, (protocol) =>
      Effect.flatMap(talk(protocol, { options: { temperature: 0.5, topP: 0.25 } }), ({ say }) => say("hello")),
    );
    const [anthropic, responses, completions, google] = apis.asked.map(({ body }) => body);
    const sampling = { temperature: 0.5, top_p: 0.25 };
    expect(anthropic).toMatchObject({ ...sampling, max_tokens: 5000 });
    expect(responses).toMatchObject({ ...sampling, max_output_tokens: 5000 });
    expect(completions).toMatchObject(sampling);
    expect([completions?.["max_tokens"], completions?.["max_completion_tokens"]]).toContain(5000);
    expect(google).toMatchObject({ generationConfig: { temperature: 0.5, topP: 0.25, maxOutputTokens: 5000 } });
  }),
);

it.live("makes up no longest answer where nobody knows it, but for the protocol that needs one", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    yield* Effect.forEach(PROTOCOLS, (protocol) => Effect.flatMap(talk(protocol), ({ say }) => say("hello")));
    const [anthropic, ...others] = apis.asked.map(({ body }) =>
      [body, body["generationConfig"] ?? {}].flatMap(Object.keys).filter((name) => /max.*tokens/i.test(name)),
    );
    expect(anthropic).toEqual(["max_tokens"]);
    expect(others).toEqual([[], [], []]);
  }),
);

const BUSY = { status: 503, body: JsonText.of({ error: { type: "overloaded_error", message: "Busy" } }) };
it.live("tries again as often as is set, and says then what the provider said", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const never = yield* talk("anthropic-messages", { options: { retries: 0 } });
    apis.failing.push(BUSY);
    yield* never.say("hello");
    expect(apis.asked).toHaveLength(1);
    expect(never.last()).toMatchObject({
      error: expect.stringContaining("Busy"),
      isUnable: true,
      failureKind: "transient",
    });
    const once = yield* talk("anthropic-messages", { options: { retries: 1 } });
    apis.failing.push(BUSY);
    yield* once.say("hello");
    expect(apis.asked).toHaveLength(3);
    expect(once.last()).toMatchObject({ text: "Yes.", error: null });
  }),
);

it.live("keeps the beginning of a refusal that says the whole request back", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const raw = "iVBORw0K".repeat(100_000);
    const error = { type: "invalid_request_error", message: "No such tool", metadata: { raw } };
    yield* Effect.forEach(PROTOCOLS, (protocol) =>
      Effect.gen(function* () {
        const { last, say } = yield* talk(protocol, { options: { retries: 0 } });
        apis.failing.push({ status: 400, body: JsonText.of({ type: "error", error }) });
        yield* say("hello");
        const said = last()?.error ?? "";
        expect({ protocol, isSaid: said.includes("No such tool"), isShort: said.length < 5100 }).toEqual({
          protocol,
          isSaid: true,
          isShort: true,
        });
      }),
    );
  }),
);

it.live("says of an account with nothing left what that means, which some call a wrong request", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk("anthropic-messages");
    const error = { type: "invalid_request_error", message: "You're out of extra usage." };
    apis.failing.push({ status: 400, body: JsonText.of({ type: "error", error }) });
    yield* say("hello");
    expect(apis.asked).toHaveLength(1);
    expect(last()).toMatchObject({
      failureKind: "quota",
      error: expect.stringMatching(/has no usage left.*: You're out of extra usage\.$/),
      isUnable: true,
    });
  }),
);

it.live("has the provider keep a conversation for as long as is set", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const model = { ...NOTHING_KNOWN, id: ModelId.make(`pier/${KNOWN}`) };
    for (const cache of [60, 5]) {
      yield* Effect.flatMap(talk("anthropic-messages", { model, cache }), ({ say }) => say("hello"));
    }
    expect(apis.asked.map(({ body }) => JsonText.of(body).includes('"ttl":"1h"'))).toEqual([true, false]);
  }),
);

/** Whether a request of some 18,000 tokens was read from what the provider keeps. */
const readIn = (used: Used["models"] | undefined) =>
  Object.values(used ?? {}).map(({ cacheRead, input, cacheWrite }) => ({
    isRead: cacheRead > 15_000,
    isLittleElse: input + cacheWrite < 1000,
  }));
it.live("reads what is asked beside a conversation, and its summary, from what the provider keeps of it", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    apis.caches = true;
    const { kept, say, session } = yield* talk("anthropic-messages", {
      model: { ...NOTHING_KNOWN, id: ModelId.make(`pier/${KNOWN}`) },
      cache: 60,
      options: { keepRecentTokens: 1000 },
    });
    yield* Effect.forEach(["pears", "plums", "figs"], (word) => say(`${word} `.repeat(4000)));
    const said = apis.asked.length;
    const beside = yield* session.aside?.("What comes next?") ?? Effect.die("It has no such question");
    expect(readIn(beside.used)).toEqual([{ isRead: true, isLittleElse: true }]);
    yield* session.compact?.() ?? Effect.void;
    const summary = kept.events.flatMap((event) => (event._tag === "Compacted" ? [event.used?.models] : []));
    expect(summary.map(readIn)).toEqual([[{ isRead: true, isLittleElse: true }]]);
    // Neither was asked for a second time, without all that.
    expect(apis.asked).toHaveLength(said + 2);
  }),
);

const HOURS = 3 * 3600;
const refusing = (body: object, headers = {}, status = 429) => ({ status, body: JsonText.of(body), headers });
const message = "You have reached your limit.";
it.live.each<readonly [string, Protocol, (resets: number) => ReturnType<typeof refusing>, boolean]>([
  [
    "in a header",
    "anthropic-messages",
    () => refusing({ type: "error", error: { type: "rate_limit_error", message } }, { "retry-after": `${HOURS}` }),
    true,
  ],
  [
    "as a moment",
    "openai-responses",
    (resets) => refusing({ error: { type: "usage_limit_reached", message, resets_at: resets } }),
    true,
  ],
  ["in words", "openai-completions", () => refusing({ error: { message: "Please try again in 3h0m0s." } }), true],
  [
    "as a delay",
    "google",
    () => refusing({ error: { code: 429, message, details: [{ retryDelay: `${HOURS}s` }] } }),
    true,
  ],
  ["not at all", "openai-completions", () => refusing({ error: { message } }), false],
  [
    "of another error",
    "openai-completions",
    () => refusing({ error: { message } }, { "retry-after": `${HOURS}` }, 503),
    false,
  ],
])("says until when a limit lasts, where that is told %s", ([, protocol, refusal, isLimit]) =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk(protocol, { options: { retries: 0 } });
    const resets = Math.floor(Date.now() / 1000) + HOURS;
    apis.failing.push(refusal(resets));
    yield* say("hello");
    expect(last()?.error).toEqual(expect.any(String));
    if (isLimit) {
      expect(last()).toMatchObject({ failureKind: "rate_limit", retryAfter: expect.closeTo(HOURS * 1000, -6) });
    }
    expect(last()?.limit).toEqual(isLimit ? { resetsAt: expect.closeTo(resets * 1000, -6) } : undefined);
  }),
);

it.live("counts a call by the size of its context, and says of no unknown price that it is nothing", () =>
  Effect.gen(function* () {
    const rates = { cacheRead: 0, cacheWrite: 0 };
    const price = {
      ...rates,
      input: 100,
      output: 1000,
      tiers: [{ ...rates, above: 20_000, input: 200, output: 3000 }],
    };
    const [priced, unpriced] = [yield* begun({ price }), yield* begun()];
    const usedIn = Effect.fnUntraced(function* ({ talk }: typeof priced, text: string) {
      const { kept, say } = yield* talk("anthropic-messages");
      yield* say(text);
      const all = kept.events.flatMap((event) =>
        event._tag === "Item" ? Object.values(event.used?.models ?? {}) : [],
      );
      return yield* Effect.fromNullishOr(all[0]);
    });
    const cheap = yield* usedIn(priced, "hello");
    const dear = yield* usedIn(priced, "word ".repeat(20_000));
    expect(cheap.cost).toBeCloseTo((cheap.input * 100 + cheap.output * 1000) / 1_000_000, 8);
    expect(dear.input).toBeGreaterThan(20_000);
    expect(dear.cost).toBeCloseTo((dear.input * 200 + dear.output * 3000) / 1_000_000, 8);
    expect((yield* usedIn(unpriced, "hello")).cost).toBeNull();
  }),
);

it.live("ends a turn after as many rounds of calls as it may take, and says why", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { kept, say } = yield* talk("anthropic-messages", { maxSteps: 2 });
    yield* say("LOOP");
    expect(apis.asked).toHaveLength(2);
    expect(kept.items().filter(({ _tag }) => _tag === "ToolResult")).toHaveLength(2);
    expect(kept.events.at(-1)).toMatchObject({
      _tag: "Ended",
      state: "failed",
      reason: expect.stringContaining("many steps"),
    });
  }),
);

it.live("writes nothing and asks nobody once another server has the thread", () =>
  Effect.gen(function* () {
    let isLost = false;
    const threadId = ThreadId.make("00000000-0000-4000-8000-000000000001");
    const { apis, talk } = yield* begun();
    const { kept, say, submit } = yield* talk(
      "anthropic-messages",
      {},
      Effect.suspend(() => (isLost ? Effect.fail(new LeaseLost({ threadId })) : Effect.void)),
    );
    yield* say("hello");
    const before = kept.events.length;
    isLost = true;
    const refused = yield* Effect.exit(submit("still there?"));
    expect(refused._tag).toBe("Failure");
    expect([kept.events.length, apis.asked.length]).toEqual([before, 1]);
  }),
);

/** About a thousand tokens for the stand-in, and for Pi. */
const LONG = "word ".repeat(800);
it.live("sums up from where it is told to on, and not before", () =>
  Effect.gen(function* () {
    const { talk } = yield* begun({ window: 200_000 });
    const summaries = Effect.fnUntraced(function* (compactAt: number) {
      const { kept, say } = yield* talk("anthropic-messages", { compactAt, options: { keepRecentTokens: 1000 } });
      yield* Effect.forEach(["one", "two", "three", "four", "five"], (word) => say(`${word} ${LONG.repeat(6)}`));
      return kept.events.filter(({ _tag }) => _tag === "Compacted").length;
    });
    expect(yield* summaries(20_000)).toBeGreaterThan(0);
    expect(yield* summaries(180_000)).toBe(0);
  }),
);

const SCHEMA = { type: "object", properties: { height: { type: "number" } }, required: ["height"] };

it.live("has the provider hold an answer to a schema, in each protocol that has a way for it", () =>
  Effect.gen(function* () {
    const { apis, ask } = yield* begun();
    const said = yield* Effect.forEach(PROTOCOLS, (protocol) => ask(protocol, { schema: SCHEMA }));
    expect(said.map(({ text }) => text)).toEqual(["Yes.", "Yes.", "Yes.", "Yes."]);
    const [anthropic, responses, completions, google] = apis.asked.map(({ body }) => body);
    expect(anthropic).toMatchObject({ output_config: { format: { type: "json_schema", schema: SCHEMA } } });
    expect(responses).toMatchObject({ text: { format: { type: "json_schema", strict: true, schema: SCHEMA } } });
    expect(google).toMatchObject({
      generationConfig: { responseMimeType: "application/json", responseJsonSchema: SCHEMA },
    });
    expect(completions).not.toHaveProperty("response_format");
  }),
);

it.live("asks once more without the schema where the provider refuses it, and only then", () =>
  Effect.gen(function* () {
    const { apis, ask } = yield* begun();
    const refusal = { status: 400, body: '{"error":{"message":"no such parameter"}}' };
    apis.failing.push(refusal);
    expect(yield* ask("anthropic-messages", { schema: SCHEMA })).toMatchObject({ text: "Yes." });
    expect(apis.asked.map(({ body }) => "output_config" in body)).toEqual([true, false]);
    apis.failing.push(refusal);
    expect((yield* ask("anthropic-messages")).problem).toContain("no such parameter");
    expect(apis.asked).toHaveLength(3);
  }),
);

it.live("asks an overloaded provider again, as often as is said", () =>
  Effect.gen(function* () {
    const { apis, ask } = yield* begun();
    const overload = { status: 529, body: '{"error":{"message":"overloaded"}}', headers: { "retry-after-ms": "1" } };
    apis.failing.push(overload, overload);
    expect(yield* ask("anthropic-messages")).toMatchObject({ text: "Yes." });
    expect(apis.asked).toHaveLength(3);
    apis.failing.push(overload, overload);
    expect((yield* ask("anthropic-messages", { options: { retries: 0 } })).problem).toContain("overloaded");
    expect(apis.asked).toHaveLength(4);
  }),
);

it.live("asks for Fast on both OpenAI protocols and Ultrafast only on Responses", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    for (const protocol of PROTOCOLS) {
      for (const speed of ["normal", "fast", "ultrafast"] as const) {
        const { say } = yield* talk(protocol, { speed });
        yield* say("hello");
      }
    }
    const none = [undefined, undefined, undefined];
    const tiers = [undefined, "priority", "ultrafast"];
    expect(apis.asked.map(({ body }) => body["service_tier"])).toEqual([
      ...none,
      ...tiers,
      undefined,
      "priority",
      undefined,
      ...none,
    ]);
  }),
);

it.live("runs a message queued while an earlier turn failed with a stream disconnect", () =>
  Effect.gen(function* () {
    const started = yield* Deferred.make<void>();
    const failNow = yield* Deferred.make<void>();
    const faux = fauxProvider();
    const run = Effect.runPromiseWith(yield* Effect.context());
    faux.setResponses([
      () =>
        run(
          Effect.gen(function* () {
            yield* Deferred.succeed(started, undefined);
            yield* Deferred.await(failNow);
            return fauxAssistantMessage("", {
              stopReason: "error",
              errorMessage:
                "stream error: stream disconnected before completion: stream closed before response.completed",
            });
          }),
        ),
      fauxAssistantMessage("answered queued"),
    ]);
    const model = faux.getModel();
    const around = Layer.merge(
      storagesTest(),
      Layer.succeed(Models, { own: [], get: () => Effect.succeed({ model, provider: faux.provider }) }),
    );
    const engine = yield* Effect.provide(makePiEngine(), around);
    const kept = makeKept();
    const { session, submit } = yield* begin(engine, kept, {
      settings: { ...settingsFor(ModelId.make(`${model.provider}/${model.id}`)), options: { retries: 0 } },
    });
    yield* submit("first turn", "m1");
    yield* Deferred.await(started);
    yield* submit("queued while failing", "m2");
    yield* Deferred.succeed(failNow, undefined);
    yield* session.settled;
    expect(kept.once().filter((event) => event._tag === "Taken" || event._tag === "Ended")).toMatchObject([
      { _tag: "Taken", messageId: "m1" },
      { _tag: "Ended", state: "failed" },
      { _tag: "Taken", messageId: "m2" },
      { _tag: "Ended", state: "done" },
    ]);
    expect(kept.items().at(-1)).toMatchObject({ _tag: "Assistant", text: "answered queued" });
  }),
);

it.live.each<readonly [number, string]>([
  [401, "auth"],
  [429, "rate_limit"],
  [529, "overloaded"],
])("leaves retries to Loft: %i %s", ([status, failureKind]) =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk("anthropic-messages", { managesRetries: true, options: { retries: 1 } });
    apis.failing.push({ status, body: JsonText.of({ error: { message: "Busy" } }) });
    yield* say("hello");
    expect(apis.asked).toHaveLength(1);
    expect(last()).toMatchObject({ failureKind, isUnable: true });
  }),
);

const gatewayFailure = (reason: string) => ({
  status: 503,
  body: JsonText.of({
    error: {
      message: `auth_unavailable: no auth available (last upstream error: ${reason})`,
      type: "server_error",
      code: "internal_server_error",
    },
  }),
});

const TIMEOUT = gatewayFailure(
  "upstream connect error or disconnect/reset before headers. reset reason: connection timeout",
);
const OVERLOAD = "server_is_overloaded: Busy";

it.live.each([TIMEOUT, gatewayFailure(OVERLOAD)])("retries before recording a refusal: $body", (failure) =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const skipped: Array<number> = [];
    const { kept, last, say } = yield* talk(
      "openai-responses",
      { managesRetries: true, options: { retries: 5 } },
      Effect.void,
      { waitToRetry: (delay) => Effect.sync(() => void skipped.push(delay)) },
    );
    apis.failing.push(failure, failure, failure);
    yield* say("hello");
    expect(apis.asked).toHaveLength(3);
    expect(last()).toMatchObject({ failureKind: "transient", isUnable: true, retriesHandled: true });

    apis.failing.push(failure, failure);
    yield* say("continue");
    expect(apis.asked).toHaveLength(6);
    expect(skipped).toEqual([1000, 2000, 1000, 2000]);
    expect(kept.works.map(({ outcome }) => outcome)).toEqual(["error", "error", "error", "error", "error", "stop"]);
    expect(kept.items()).toMatchObject([{ error: expect.stringContaining("auth_unavailable") }, { error: null }]);
  }),
);

it.live("recognizes CLIProxyAPI without an available sign-in behind a 503", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk("openai-responses", { managesRetries: true });
    const error = { code: "auth_unavailable", message: "No auth available" };
    apis.failing.push({ status: 503, body: JsonText.of({ error }) });
    yield* say("hello");
    expect(apis.asked).toHaveLength(1);
    expect(last()).toMatchObject({ failureKind: "auth", isUnable: true });
  }),
);

it.live("does not replay a gateway overload after the stream starts", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk("openai-responses", { managesRetries: true });
    const error = {
      type: "error",
      code: "auth_unavailable",
      message: `auth_unavailable: no auth available (last upstream error: ${OVERLOAD})`,
    };
    apis.failing.push({
      status: 200,
      body: `data: ${JsonText.of(error)}\n\n`,
      headers: { "content-type": "text/event-stream" },
    });
    yield* say("hello");
    expect(last()).toMatchObject({
      error: expect.stringContaining(OVERLOAD),
      failureKind: "transient",
      retriesHandled: true,
    });
    expect(apis.asked).toHaveLength(1);
  }),
);

it.live("recognizes an interrupted HTTP 200 response as transient", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk("openai-responses", { managesRetries: true });
    apis.failing.push({ status: 200, body: "data: [DONE]\n\n", headers: { "content-type": "text/event-stream" } });
    yield* say("hello");
    expect(last()).toMatchObject({ failureKind: "transient", isUnable: true });
    expect(apis.asked).toHaveLength(1);
  }),
);

/** A word may come whole, without having been told in pieces before. */
type Part = "thought" | "word" | "whole word" | "nothing";
/** An answer of OpenAI's that ends well, of thoughts and words in this order. */
const answerOf = (parts: ReadonlyArray<Part>) => {
  const output = parts.map((part, nth) =>
    part === "thought"
      ? { type: "reasoning", id: `rs_${nth}`, summary: [{ type: "summary_text", text: "Wait." }] }
      : {
          type: "message",
          id: `msg_${nth}`,
          role: "assistant",
          status: "completed",
          content: [{ type: "output_text", text: part === "nothing" ? "" : "Yes.", annotations: [] }],
        },
  );
  const told = [
    ...output.flatMap((item, nth) => [
      { type: "response.output_item.added", output_index: nth, item: { ...item, content: [], summary: [] } },
      ...(parts[nth] === "word" || parts[nth] === "nothing"
        ? [
            {
              type: "response.output_text.delta",
              item_id: item.id,
              output_index: nth,
              content_index: 0,
              delta: parts[nth] === "word" ? "Yes." : "",
            },
          ]
        : []),
      { type: "response.output_item.done", output_index: nth, item },
    ]),
    { type: "response.completed", response: { id: "resp", status: "completed", output } },
  ];
  return {
    status: 200,
    body: told.map((event) => `data: ${JsonText.of(event)}\n\n`).join(""),
    headers: { "content-type": "text/event-stream" },
  };
};
const thoughts = (count: number) => Array.from({ length: count }, (): Part => "thought");

it.live.each<readonly [string, ReadonlyArray<Part>]>([
  ["thoughts alone", thoughts(3000)],
  ["thoughts after a word", ["word", ...thoughts(3000)]],
  ["thoughts around an empty text", [...thoughts(299), "nothing", ...thoughts(299)]],
])("ends an answer that goes round: %s", ([, parts]) =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    // Pi itself must not take it for something that passes, whoever sees to retries.
    for (const managesRetries of [{ managesRetries: true as const }, {}]) {
      const { kept, last, say } = yield* talk("openai-responses", managesRetries);
      const before = apis.asked.length;
      apis.failing.push(answerOf(parts));
      yield* say("hello");
      expect(apis.asked).toHaveLength(before + 1);
      expect(last()).toMatchObject({ error: expect.stringContaining("went round in its thoughts"), wentRound: true });
      expect([last()?.failureKind, last()?.isUnable, last()?.stopped]).toEqual([undefined, undefined, undefined]);
      expect(kept.events.at(-1)).toMatchObject({ _tag: "Ended", state: "failed" });
    }
  }),
);

it.live("leaves a long answer alone that says something between its thoughts", () =>
  Effect.gen(function* () {
    const { apis, talk } = yield* begun();
    const { last, say } = yield* talk("openai-responses", { managesRetries: true });
    apis.failing.push(answerOf([...thoughts(299), "word", ...thoughts(299), "whole word", ...thoughts(299), "word"]));
    yield* say("hello");
    expect(last()).toMatchObject({ text: "Yes.Yes.Yes.", error: null });
  }),
);

it.live("stops a managed retry without reporting the refused attempt", () =>
  Effect.gen(function* () {
    const waiting = yield* Deferred.make<void>();
    const cancelled = yield* Deferred.make<void>();
    const { apis, talk } = yield* begun();
    const { session, submit, kept } = yield* talk("openai-responses", { managesRetries: true }, Effect.void, {
      waitToRetry: () =>
        Effect.andThen(Deferred.succeed(waiting, undefined), Effect.never).pipe(
          Effect.onInterrupt(() => Deferred.succeed(cancelled, undefined)),
        ),
    });
    apis.failing.push(TIMEOUT);
    yield* submit("hello");
    yield* Deferred.await(waiting).pipe(waitFor("the backoff"));

    yield* session.stop.pipe(waitFor("the stop"));
    yield* session.settled;
    expect(Deferred.isDoneUnsafe(cancelled)).toBe(true);
    expect(apis.asked).toHaveLength(1);
    expect(kept.events.filter((event) => event._tag === "Ended")).toMatchObject([{ state: "stopped" }]);
  }),
);
