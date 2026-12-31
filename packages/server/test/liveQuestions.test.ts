// @module-tag database
import { CallId } from "@loft/domain/CallId";
import type { Answer, Request } from "@loft/domain/Request";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import { waitUntil } from "@loft/domain/testing/waiting";
import type { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";

import { Requests } from "../src/access/Requests.ts";
import { makeLiveQuestions } from "../src/agent/liveQuestions.ts";
import { answer } from "./support/kits/mcpServer.ts";
import { thread } from "./support/loft/acting.ts";
import { LoftTest } from "./support/loft/loftTest.ts";

const SURE = {
  _tag: "Form",
  from: "tracker",
  message: "Are you sure?",
  fields: [{ name: "yes", label: "yes", required: false, type: { _tag: "Boolean" } }],
} as const;
const YES: Answer = { _tag: "Filled", values: { yes: true } };

/** What a thread is asked, though it has no agent at work here. */
const openIn = (id: ThreadId) =>
  Effect.flatMap(Requests, ({ ofThread }) => ofThread(id)).pipe(
    Effect.map((all) => all.filter((one) => one.answer === null)),
    waitUntil("a question", ({ length }) => length > 0),
  );

/**
 * A server asks while some calls run, and the first of them ends. While the question is on its way from that to the
 * second, the second ends too, and `then` is what happens right after the question has come to it.
 */
const asTwoEnd = Effect.fnUntraced(function* (
  names: ReadonlyArray<string>,
  then: (question: Request | undefined) => Effect.Effect<void, unknown, Requests> = () => Effect.void,
) {
  const requests = yield* Requests;
  const started = yield* thread([]);
  const around = yield* Deferred.make<{ readonly before: Effect.Effect<void>; readonly after: Effect.Effect<void> }>();
  const questions = yield* makeLiveQuestions(started.id).pipe(
    Effect.provideService(Requests, {
      ...requests,
      handOn: Effect.fnUntraced(function* (place, callId) {
        const { before, after } = yield* Deferred.await(around);
        yield* before;
        const isMoved = yield* requests.handOn(place, callId);
        yield* after;
        return isMoved;
      }),
    }),
  );
  const calls = yield* Effect.forEach(names, (name) =>
    Effect.gen(function* () {
      const callId = CallId.make(name);
      const scope = yield* Scope.fork(yield* Effect.scope);
      yield* Scope.provide(questions.during(callId), scope);
      // Whatever a call still asks is taken back once its end is written down.
      return { callId, end: Effect.andThen(Scope.close(scope, Exit.void), requests.callEnded(started.id, callId)) };
    }),
  );
  const asking = yield* Effect.forkScoped(questions.ask({ ask: SURE, callIds: calls.map(({ callId }) => callId) }));
  const [question] = yield* openIn(started.id);
  const [first, second] = calls;
  yield* Deferred.succeed(around, {
    before: yield* Effect.cached(second?.end ?? Effect.void),
    after: yield* Effect.cached(Effect.orDie(Effect.provideService(then(question), Requests, requests))),
  });
  yield* first?.end ?? Effect.void;
  return { started, question, asking };
});

layer(LoftTest(), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("leaves no question open that nobody waits for, where the call that was to ask it ends just then", () =>
    Effect.gen(function* () {
      const { started, asking } = yield* asTwoEnd(["one", "two"]);
      expect(yield* Fiber.join(asking)).toEqual({ _tag: "Declined" });
      expect(yield* (yield* Requests).ofThread(started.id)).toEqual([]);
    }),
  );

  it.effect("has a third call ask the same question, where the second one ends just as it was to ask", () =>
    Effect.gen(function* () {
      const { started, question, asking } = yield* asTwoEnd(["one", "two", "three"]);
      const open = yield* openIn(started.id);
      expect(open).toMatchObject([{ id: question?.id, callId: "three" }]);
      yield* answer(open[0], YES);
      expect(yield* Fiber.join(asking)).toEqual(YES);
    }),
  );

  it.effect("takes an answer that comes just as the question goes from a call to one that ends", () =>
    Effect.gen(function* () {
      const { started, question, asking } = yield* asTwoEnd(["one", "two", "three"], (one) => answer(one, YES));
      expect(yield* Fiber.join(asking)).toEqual(YES);
      expect(yield* (yield* Requests).ofThread(started.id)).toMatchObject([{ id: question?.id }]);
    }),
  );
});
