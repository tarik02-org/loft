// @module-tag database
import { answeredKey, ThreadInbox } from "../src/history/ThreadInbox.ts";
import { ask } from "@loft/database/Store";
import type { Answer } from "@loft/domain/Request";
import { Approvers } from "@loft/plugin/server/Approvers";
import type { Approval, ToApprove } from "@loft/plugin/server/Approvers";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import type { ThreadId } from "@loft/domain/Thread";
import { waitUntil } from "@loft/domain/testing/waiting";
import { expect, layer } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Patience } from "../src/access/patience.ts";
import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { Threads } from "../src/threads/Threads.ts";
import { Waiting } from "../src/threads/Waiting.ts";
import { WaitingStore } from "../src/threads/WaitingStore.ts";
import { WaitingStoreLive } from "../src/threads/WaitingStoreLive.ts";
import { askedBy, quiet, say, settled, start, thread } from "./support/loft/acting.ts";
import { LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { BOIL, kettlePlugin } from "./support/kits/kettle.ts";
import { call, reportsIn, resultOf, texts } from "./support/plain.ts";
import { childrenOf, itemsOf, lastPosition } from "./support/threads.ts";

// What is there of all parts together: the engine, scripts, subagents and what wakes them, which no smaller test has.

const SHORT = Layer.succeed(Patience, { small: Duration.millis(200), great: Duration.millis(400) });
let judged: Approval = { _tag: "Ask" };
const seen: Array<ToApprove> = [];
const judge = ServerPlugin.make({
  id: "judge",
  name: "Judge",
  description: "",
  layer: Approvers.add({
    title: "The judge",
    decide: (one) =>
      Effect.sync(() => {
        seen.push(one);
        return judged;
      }),
  }),
});
const options = { plugins: [kettlePlugin, judge] };

/** The card that an agent went on without. */
const left = Effect.fnUntraced(function* (id: ThreadId) {
  const [card] = yield* askedBy(id).pipe(
    waitUntil("the agent to go on without an answer", (all) => all.some(({ leftAt }) => leftAt !== undefined)),
  );
  return yield* Effect.fromNullishOr(card);
});
const answer = (id: Parameters<Requests["Service"]["answer"]>[0], said: Answer) =>
  Effect.flatMap(Requests, (requests) => requests.answer(id, said));
/** Once the agent was told of an answer, and rests: what it was told, and what it has said to that. */
const heard = Effect.fnUntraced(function* (id: ThreadId, text: string) {
  const items = yield* quiet(id, 0).pipe(
    waitUntil(`thread ${id} to be told`, (all) =>
      all.some(({ content }) => content._tag === "User" && content.note !== undefined && content.text.includes(text)),
    ),
  );
  return items.flatMap(({ content }) => (content._tag === "User" && content.note !== undefined ? [content] : []));
});

layer(LoftThatStops(options).pipe(Layer.provide(SHORT)), { excludeTestServices: true, timeout: "2 minutes" })((it) => {
  it.effect(
    "goes on without an answer, hears of a yes once its turn is over, also after a restart, and does it once",
    () =>
      Effect.gen(function* () {
        const { id, card } = yield* onServer(
          Effect.gen(function* () {
            const { id: threadId } = yield* thread();
            const refused = resultOf(yield* say(threadId, BOIL));
            expect(refused).toMatchObject({ isError: true, isRefused: true });
            expect(refused?.text).toContain("Nobody has answered yet");
            return { id: threadId, card: yield* left(threadId) };
          }),
        );
        yield* restart(options);
        yield* onServer(
          Effect.gen(function* () {
            yield* answer(card.id, { _tag: "Approved" });
            const [told, ...more] = yield* heard(id, "now allows");
            expect(told).toMatchObject({
              from: "automation",
              text: expect.stringContaining("Nothing was done by that"),
            });
            expect(more).toEqual([]);
            expect(yield* ask((yield* ThreadInbox).has(id, answeredKey(card.id)))).toBe(true);
          }),
        );
        yield* restart(options);
        yield* onServer(
          Effect.gen(function* () {
            expect(resultOf(yield* say(id, BOIL))).toMatchObject({ isError: false, text: "Water for Tea" });
            expect(resultOf(yield* say(id, BOIL))).toMatchObject({ isRefused: true });
          }),
        );
      }),
  );

  it.effect("asks the approver about the same only once the person has said something, and tells it what is open", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        // Nobody says anything with it.
        const again = Effect.fnUntraced(function* (text: string) {
          const position = yield* lastPosition(id);
          yield* (yield* Threads).enqueue(id, { source: "automation", text, ceiling: null });
          yield* (yield* AgentRunner).wake(id);
          return resultOf(yield* settled(id, position));
        });
        yield* again(call("boil", { for: "Tea", in: "the pot" }));
        const card = yield* left(id);
        seen.length = 0;
        judged = { _tag: "Allow", reason: "you asked for it", by: 0 };
        expect((yield* again(call("boil", { in: "the pot", for: "Tea" })))?.text).toContain(
          "They are not asked a second time",
        );
        expect(seen).toEqual([]);
        judged = { _tag: "Ask" };
        yield* again(call("boil", { for: "Weak tea" }));
        expect(seen.map(({ unanswered }) => unanswered)).toMatchObject([[{ action: { target: "kettle/boil" } }]]);
        expect(seen[0]?.steps.every((step) => !JSON.stringify(step).includes("answered"))).toBe(true);

        judged = { _tag: "Allow", reason: "you wrote yes", by: 0 };
        yield* say(id, "= Yes, tea");
        expect(yield* again(call("boil", { for: "Tea", in: "the pot" }))).toMatchObject({
          isError: false,
          text: "Water for Tea",
        });
        expect(yield* (yield* Requests).get(card.id)).toMatchObject({ answer: { approver: { name: "The judge" } } });
        judged = { _tag: "Ask" };
      }),
    ),
  );

  it.effect("tells it of a late no too, with the note", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* say(id, BOIL);
        yield* answer((yield* left(id)).id, { _tag: "Declined", note: "Coffee it is" });
        const [told] = yield* heard(id, "declines");
        expect(told?.text).toContain("Coffee it is");
      }),
    ),
  );

  it.effect("gives a script the same in place of a result, and lets its other calls go on", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        const code = [
          'const tea = tools.boil({ for: "Tea" }).catch((error) => String(error));',
          'const file = await tools.bash({ command: "echo beside" });',
          "return [await tea, file.output.trim()];",
        ].join("\n");
        const result = resultOf(yield* say(id, call("codemode", { code })));
        expect(result).toMatchObject({ isError: false });
        expect(result?.text).toContain("Nobody has answered yet");
        expect(result?.text).toContain("beside");
        yield* left(id);
      }),
    ),
  );

  it.effect("has a subagent answer without it, and tells its own agent what came of a late yes", () =>
    onServer(
      Effect.gen(function* () {
        const { id } = yield* thread();
        yield* say(id, call("delegate", { title: "Tea", task: BOIL }));
        const child = yield* Effect.fromNullishOr((yield* childrenOf(id))[0]);
        const first = reportsIn(yield* quiet(id, 1));
        expect(first).toHaveLength(1);
        const card = yield* left(child.id);
        // Nobody who waits for one of them waits for the card.
        const waits = yield* Waiting;
        expect([yield* waits.of(id), yield* waits.of(child.id)]).toEqual([[], []]);
        const known = (yield* Effect.provide(
          Effect.flatMap(WaitingStore, (store) => store.known([child.id])),
          WaitingStoreLive,
        )).map(({ isWorking }) => isWorking);
        expect(known).toEqual([false]);
        yield* answer(card.id, { _tag: "Approved" });
        yield* heard(child.id, "now allows");
        expect(reportsIn(yield* quiet(id, 2))).toHaveLength(2);
      }),
    ),
  );

  it.effect("takes the card back once the agent is stopped, or its message is edited away", () =>
    onServer(
      Effect.gen(function* () {
        const [requests, runner] = [yield* Requests, yield* AgentRunner];
        const { id } = yield* thread();
        yield* say(id, BOIL);
        yield* left(id);
        yield* runner.stop(id);
        const open = Effect.map(requests.ofThread(id), (all) => all.filter((one) => one.answer === null));
        expect(yield* open).toEqual([]);

        yield* start(id, BOIL);
        yield* left(id);
        yield* quiet(id, 0);
        yield* runner.endStrays(id);
        expect(yield* open).toHaveLength(1);
        const items = yield* itemsOf(id);
        const { position } = yield* Effect.fromNullishOr(
          items.findLast(({ content }) => content._tag === "User" && content.text === BOIL),
        );
        yield* (yield* Threads).edit(id, { position, message: { text: "= Never mind", attachmentIds: [] } });
        yield* runner.endStrays(id);
        expect(texts(items).join("\n")).toContain("Nobody has answered yet");
        expect(yield* open).toEqual([]);
      }),
    ),
  );
});
