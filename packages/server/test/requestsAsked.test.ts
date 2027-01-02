import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { CallId } from "@loft/domain/CallId";
import type { Longer } from "@loft/domain/ByHand";
import type { Answer, Ask, QuestionsAsk, Request } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { failureOf } from "@loft/domain/testing/forFile";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import { CallResumes, CallStop } from "@loft/engine/Tool";
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";

import { RequestStore } from "../src/access/RequestStore.ts";
import { requestStoreTest } from "../src/access/RequestStoreTest.ts";
import { Requests } from "../src/access/Requests.ts";
import type { Before } from "../src/access/Requests.ts";
import { makeRequests } from "../src/access/RequestsLive.ts";
import { Projects } from "../src/projects/Projects.ts";
import { SaidByHand } from "../src/access/SaidByHand.ts";
import { ThreadStore } from "../src/history/ThreadStore.ts";
import { VISIT, approvalOf, questions } from "./support/contracts/requestStore.ts";
import { nobodyOutside } from "./support/fakes/nobodyOutside.ts";
import { approved } from "./support/longer.ts";

const FORM: Exclude<Ask, QuestionsAsk> = {
  _tag: "Form",
  from: "github",
  message: "Where?",
  fields: [
    { name: "repository", label: "Repository", required: true, type: { _tag: "Text" } },
    { name: "count", label: "Count", required: false, type: { _tag: "Number", integer: true } },
  ],
};
const once = { _tag: "Approved" } as const;
const callId = CallId.make("a-call");

/** Requests of one thread, on a server that may end and be followed by another one. What is stored outlives both. */
const makeAsking = Effect.gen(function* () {
  const threadId = ThreadId.make("a-thread");
  const said: Array<{ readonly longer: Longer; readonly word: "allow" | "never" }> = [];
  const closed = new Set([threadId]);
  const stored = Context.get(yield* Layer.build(requestStoreTest(new Map([[threadId, {}]]))), RequestStore);
  const around = Layer.mergeAll(
    Layer.succeed(RequestStore, stored),
    Layer.mock(ThreadStore, { openWithParent: (id) => Effect.sync(() => void closed.delete(id)) }),
    Layer.mock(SaidByHand, { say: (_call, longer, word) => Effect.sync(() => void said.push({ longer, word })) }),
    Layer.mock(Projects, { comeBack: () => Effect.void }),
    nobodyOutside,
    WithoutDatabase,
  );
  const server = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const live = Layer.provide(Layer.effect(Requests, makeRequests()), around);
    const requests = Context.get(yield* Layer.buildWithScope(live, scope), Requests);
    /** Whether whoever calls comes back to it, as after the end of a server. */
    let resumes = false;
    let isByAgent = false;
    const calling = <A, E>(effect: Effect.Effect<A, E>) =>
      effect.pipe(
        Effect.provideService(CallResumes, () => resumes),
        Effect.provideService(CallStop, { isByAgent: () => isByAgent, cameTo: () => {} }),
        Effect.forkIn(scope, { startImmediately: true }),
      );
    return {
      requests,
      ask: (key: string, ask: Exclude<Ask, QuestionsAsk>, before?: Before) =>
        calling(requests.ask({ threadId, callId, key, ask }, before)),
      askQuestions: (ask: QuestionsAsk) => calling(requests.askQuestions({ threadId, callId, key: "asked", ask })),
      takeBack: (fiber: Fiber.Fiber<unknown, unknown>) =>
        Effect.suspend(() => {
          isByAgent = true;
          return Fiber.interrupt(fiber);
        }),
      end: Effect.suspend(() => {
        resumes = true;
        return Scope.close(scope, Exit.void);
      }),
    };
  });
  const all = Effect.orDie(stored.ofThread(threadId));
  return {
    server,
    said,
    isClosed: () => closed.has(threadId),
    all,
    open: (count = 1) =>
      all.pipe(
        Effect.map((found) => found.filter(({ answer }) => answer === null)),
        waitUntil(`${count} open requests`, (found) => found.length === count),
      ),
  };
});
const the = (all: ReadonlyArray<Request>) => Effect.fromNullishOr(all[0]);

it.effect("takes only answers that fit, and the first of those", () =>
  Effect.gen(function* () {
    const { server, open, all } = yield* makeAsking;
    const { requests, ask } = yield* server;
    const waiting = yield* ask("form", FORM);
    const { id } = yield* the(yield* open());
    const wrong: ReadonlyArray<Answer> = [
      once,
      { _tag: "Visited" },
      { _tag: "Filled", values: {} },
      { _tag: "Filled", values: { repository: 5 } },
      { _tag: "Filled", values: { repository: "loft", count: 1.5 } },
      { _tag: "Filled", values: { repository: "loft", token: "x" } },
    ];
    const reasons = yield* Effect.forEach(wrong, (one) => Effect.flip(requests.answer(id, one)));
    const good: Answer = { _tag: "Filled", values: { repository: "loft" } };
    yield* requests.answer(id, good);
    // The same once more, as a page sends it that has heard nothing.
    yield* requests.answer(id, good);
    const second = yield* Effect.flip(requests.answer(id, { _tag: "Declined" }));
    expect(reasons.map((error) => (error._tag === "Rejected" ? error.reason._tag : error._tag))).toEqual(
      Array.from({ length: 6 }, () => "Invalid"),
    );
    expect(second).toMatchObject({ _tag: "Rejected", reason: { _tag: "Answered" } });
    expect(yield* Fiber.join(waiting)).toEqual(good);
    expect((yield* all).map(({ answer }) => answer)).toEqual([good]);
  }),
);

it.effect("takes only a no to a change of settings, as chats and plugins answer here too", () =>
  Effect.gen(function* () {
    const { server, open, all } = yield* makeAsking;
    const { requests, ask } = yield* server;
    const at = { _tag: "Everywhere" } as const;
    yield* ask("change", {
      _tag: "Change",
      of: {
        _tag: "Setting",
        page: "general",
        row: "part:quiet",
        title: "Muted",
        change: { isQuiet: true },
        value: "On",
      },
      why: "It is loud",
      places: [{ at, name: "Everywhere", value: "Off", source: null, before: { isQuiet: null } }],
    });
    const { id } = yield* the(yield* open());
    for (const answer of [once, { _tag: "Changed", at }, { _tag: "Outdated", at }] as const) {
      expect(yield* Effect.flip(requests.answer(id, answer))).toMatchObject({ reason: { _tag: "Invalid" } });
    }
    const no = { _tag: "Declined", note: "I like it loud" } as const;
    yield* requests.answer(id, no);
    expect((yield* all).map(({ answer }) => answer)).toEqual([no]);
  }),
);

it.effect("goes on with a request after a restart, and finds an answer that came while no server ran", () =>
  Effect.gen(function* () {
    const { server, open, all } = yield* makeAsking;
    const first = yield* server;
    yield* first.ask("visit", VISIT);
    yield* first.ask("form", FORM);
    const before = yield* open(2);
    yield* first.end;
    const between = yield* server;
    const [visit, form] = before;
    yield* between.requests.answer((yield* Effect.fromNullishOr(visit)).id, { _tag: "Visited" });
    yield* between.end;
    const second = yield* server;
    const [visited, filled] = [yield* second.ask("visit", VISIT), yield* second.ask("form", FORM)];
    const came = yield* Fiber.join(visited);
    const after = yield* open();
    yield* second.requests.answer((yield* Effect.fromNullishOr(form)).id, { _tag: "Declined" });
    expect(came).toEqual({ _tag: "Visited" });
    expect(after).toEqual([form]);
    expect(yield* Fiber.join(filled)).toEqual({ _tag: "Declined" });
    expect(yield* all).toHaveLength(2);
  }),
);

it.effect("asks anew after a restart where a call is about something else by then", () =>
  Effect.gen(function* () {
    const { server, open, all } = yield* makeAsking;
    const first = yield* server;
    yield* first.ask("leave", approvalOf("shop"));
    const { id } = yield* the(yield* open());
    yield* first.requests.answer(id, once);
    yield* first.end;
    const { ask } = yield* server;
    const waiting = yield* ask("leave", approvalOf("bank"));
    const [asked] = yield* open();
    expect(asked?.ask).toEqual(approvalOf("bank"));
    expect(yield* all).toHaveLength(1);
    expect(waiting.pollUnsafe()).toBeUndefined();
  }),
);

it.effect("keeps apart what one call asks, and withdraws what is not waited for any more", () =>
  Effect.gen(function* () {
    const { server, open } = yield* makeAsking;
    const { requests, ask } = yield* server;
    const visit = yield* ask("visit", VISIT);
    yield* ask("form", FORM);
    const both = yield* open(2);
    yield* Fiber.interrupt(visit);
    const left = yield* open();
    yield* requests.callEnded(ThreadId.make("a-thread"), callId);
    const late = yield* Effect.flip(requests.answer((yield* the(both)).id, { _tag: "Visited" }));
    expect(both.map((one) => one.ask._tag)).toEqual(["Visit", "Form"]);
    expect(left.map((one) => one.ask._tag)).toEqual(["Form"]);
    expect(late).toMatchObject({ _tag: "NotFound", entity: "Request" });
    yield* open(0);
  }),
);

it.effect("keeps what is said for longer with the answer that counts, and with no other", () =>
  Effect.gen(function* () {
    const { server, open, said } = yield* makeAsking;
    const { requests, ask } = yield* server;
    yield* ask("one", approvalOf("shop"));
    yield* ask("two", approvalOf("shop"));
    const [one, two] = yield* open(2);
    const [declined, allowed] = [yield* Effect.fromNullishOr(one), yield* Effect.fromNullishOr(two)];
    const always = yield* approved(declined);
    yield* requests.answer(declined.id, { _tag: "Declined" });
    const late = yield* Effect.flip(requests.answer(declined.id, always));
    const before = [...said];
    yield* requests.answer(allowed.id, always);
    expect(late).toMatchObject({ _tag: "Rejected", reason: { _tag: "Answered" } });
    expect(before).toEqual([]);
    expect(said).toMatchObject([{ word: "allow", longer: { place: { _tag: "Thread" } } }]);
  }),
);

it.effect("asks nobody where an approver answers, and else says why it was left to the person", () =>
  Effect.gen(function* () {
    const { server, open, isClosed } = yield* makeAsking;
    const { requests, ask } = yield* server;
    const answered = yield* ask("one", approvalOf("shop"), Effect.succeed({ _tag: "Answered", answer: once }));
    const came = yield* Fiber.join(answered);
    const [none, wasClosed] = [yield* requests.open, isClosed()];
    yield* ask("two", approvalOf("bank"), Effect.succeed({ _tag: "Unsure", unsure: "It is a lot of money" }));
    const [left] = yield* open();
    expect(came).toEqual(once);
    expect([none, wasClosed]).toEqual([[], true]);
    expect(left?.ask).toEqual(approvalOf("bank", "It is a lot of money"));
    // A question in a thread that was put aside would be found by nobody.
    expect(isClosed()).toBe(false);
  }),
);

it.effect("ends questions at their time, and then takes no answer", () =>
  Effect.gen(function* () {
    const { server, open } = yield* makeAsking;
    const { requests, askQuestions } = yield* server;
    const asked = yield* askQuestions(questions({ until: 60_000 }));
    const { id } = yield* the(yield* open());
    const during = yield* requests.open.pipe(passing("59 seconds"));
    yield* requests.open.pipe(
      passing("1 second"),
      waitUntil("the questions to be over", (found) => found.length === 0),
    );
    const late = yield* failureOf(requests.answer(id, { _tag: "YouDecide" }));
    expect(during).toHaveLength(1);
    expect(yield* Fiber.join(asked)).toEqual({ _tag: "Withdrawn", by: "time" });
    expect(late).toContain("no longer waiting");
  }),
);

it.effect("still shows questions that their agent took back", () =>
  Effect.gen(function* () {
    const { server, open, all } = yield* makeAsking;
    const { askQuestions, takeBack } = yield* server;
    const asked = yield* askQuestions(questions());
    yield* open();
    yield* takeBack(asked);
    expect((yield* all).map(({ answer }) => answer)).toEqual([{ _tag: "Withdrawn", by: "agent" }]);
  }),
);

it.effect("hears of an answer that another server was given, once it is told to look", () =>
  Effect.gen(function* () {
    const { server, open } = yield* makeAsking;
    const [one, other] = [yield* server, yield* server];
    const waiting = yield* one.ask("visit", VISIT);
    yield* other.requests.answer((yield* the(yield* open())).id, { _tag: "Visited" });
    yield* one.requests.look;
    expect(yield* Fiber.join(waiting)).toEqual({ _tag: "Visited" });
  }),
);
