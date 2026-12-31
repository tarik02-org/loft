import { CallId } from "@loft/domain/CallId";
import { credentialRefOf } from "@loft/domain/Credential";
import { RequestId } from "@loft/domain/Request";
import type { Answer, Ask, QuestionsAsk, Request } from "@loft/domain/Request";
import { ThreadId } from "@loft/domain/Thread";
import { expect, layer } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { RequestStore } from "../../../src/access/RequestStore.ts";
import type { RequestPlace } from "../../../src/access/RequestStore.ts";

/** Threads that ask, wherever they are kept. */
export class RequestGround extends Context.Service<
  RequestGround,
  {
    readonly thread: (more?: {
      readonly parentId?: ThreadId;
      /** The thread whose agent has started it, as a thread of its own. */
      readonly startedBy?: ThreadId;
      /** Whether its project is settled. */
      readonly isSettled?: boolean;
    }) => Effect.Effect<ThreadId>;
  }
>()("@loft/server/test/RequestGround") {}

export const VISIT: Extract<Ask, { readonly _tag: "Visit" }> = {
  _tag: "Visit",
  from: "github",
  message: "Sign in",
  url: "https://github.com/login",
};
export const questions = (more: Partial<QuestionsAsk> = {}): QuestionsAsk => ({
  _tag: "Questions",
  questions: [{ name: "Tide", question: "Which tide?", choices: [], several: false }],
  isAwaited: true,
  ...more,
});
export const approvalOf = (target: string, unsure?: string): Extract<Ask, { readonly _tag: "Approval" }> => ({
  _tag: "Approval",
  action: { kind: "credential.use", target, detail: "" },
  asked: {
    by: [{ kind: "basics", name: "Basics" }],
    lines: [{ _tag: "Own", what: "credentials.use" }],
    steps: [[{ _tag: "Credential", ref: credentialRefOf("shop") }]],
    ...(unsure === undefined ? {} : { unsure }),
  },
});
const CREDENTIAL: Extract<Ask, { readonly _tag: "Credential" }> = {
  _tag: "Credential",
  kind: "secret",
  purpose: "To look at the orders",
};

const placeIn = (threadId: ThreadId, key = "a", callId = "call"): RequestPlace => ({
  threadId,
  callId: CallId.make(callId),
  key,
});
/** Asks it there, open or with an answer already. */
export const add = Effect.fnUntraced(function* (
  place: RequestPlace,
  ask: Ask,
  answer: Request["answer"] = null,
  mark?: string,
) {
  const store = yield* RequestStore;
  yield* store.add(place, { ask, answer, mark });
  return yield* Effect.flatMap(store.at(place), Effect.fromNullishOr);
});
const idsOf = (all: ReadonlyArray<Request>) => all.map(({ id }) => id);

/** One that is asked for a target of this name, and has this answer. */
const said = (threadId: ThreadId, target: string, answer: Answer) =>
  add(placeIn(threadId, target), approvalOf(target), answer);

/** What a store of requests promises, wherever it keeps them. */
export const requestStoreContract = <E>(where: Layer.Layer<RequestStore | RequestGround, E>) => {
  layer(where)("a store of requests", (it) => {
    const started = Effect.flatMap(RequestGround, ({ thread }) => thread());

    it.effect("has one for each place, which stays the first that was asked there", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const place = placeIn(threadId);
        const added = [
          yield* store.add(place, { ask: VISIT, answer: null, programs: ["Harbour"] }),
          yield* store.add(place, { ask: questions(), answer: { _tag: "YouDecide" } }),
          yield* store.add(placeIn(threadId, "b"), { ask: VISIT, answer: null }),
          yield* store.add(placeIn(threadId, "a", "other"), { ask: VISIT, answer: null }),
        ];
        const all = yield* store.ofThread(threadId);
        const { id } = yield* Effect.fromNullishOr(all[0]);
        expect(added).toEqual([true, false, true, true]);
        expect(all).toHaveLength(3);
        expect(all[0]).toMatchObject({ threadId, callId: "call", ask: VISIT, answer: null, programs: ["Harbour"] });
        expect(all[1]).not.toHaveProperty("programs");
        expect([yield* store.get(id), yield* store.at(place)]).toEqual([all[0], all[0]]);
        expect(yield* store.get(RequestId.make("nowhere"))).toBeUndefined();
      }),
    );

    it.effect("asks nothing for a thread that is not there", () =>
      Effect.gen(function* () {
        const place = placeIn(ThreadId.make("00000000-0000-4000-8000-000000000000"));
        expect((yield* Effect.exit(add(place, VISIT)))._tag).toBe("Failure");
      }),
    );

    it.effect("takes the same for the same, whyever it was left to the person", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const place = placeIn(yield* started);
        yield* add(place, approvalOf("shop", "It is a lot of money"));
        const same = [
          yield* store.isSame(place, approvalOf("shop")),
          yield* store.isSame(place, approvalOf("bank")),
          yield* store.isSame({ ...place, key: "b" }, approvalOf("shop")),
        ];
        yield* store.forgetOther(place, approvalOf("shop"));
        const kept = yield* store.at(place);
        yield* store.forgetOther(place, approvalOf("bank"));
        expect(same).toEqual([true, false, false]);
        expect(kept?.ask).toEqual(approvalOf("shop", "It is a lot of money"));
        expect(yield* store.at(place)).toBeUndefined();
      }),
    );

    it.effect("keeps the first answer, and knows it again", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const place = placeIn(yield* started);
        const { id } = yield* add(place, approvalOf("shop"));
        const came = [
          yield* store.answer(id, { _tag: "Declined", note: "Not now" }),
          yield* store.answer(id, { _tag: "Declined", note: "Not now" }),
          yield* store.answer(id, { _tag: "Approved" }),
          yield* store.answer(RequestId.make("00000000-0000-4000-8000-000000000000"), { _tag: "Approved" }),
        ];
        expect(came).toEqual(["first", "same", "late", "late"]);
        expect((yield* store.at(place))?.answer).toEqual({ _tag: "Declined", note: "Not now" });
      }),
    );

    it.effect("lists those that are open, and those of a thread with its subagents, the oldest first", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* RequestStore, yield* RequestGround];
        const threadId = yield* started;
        const child = yield* ground.thread({ parentId: threadId });
        const grandchild = yield* ground.thread({ parentId: child });
        const first = yield* add(placeIn(threadId), VISIT);
        const second = yield* add(placeIn(child), VISIT, { _tag: "Visited" });
        const third = yield* add(placeIn(grandchild), VISIT);
        const mine = new Set([first.id, second.id, third.id]);
        const open = (yield* store.open).filter(({ id }) => mine.has(id));
        expect(idsOf(yield* store.ofThread(threadId))).toEqual([first.id, second.id]);
        expect(idsOf(yield* store.ofThread(child))).toEqual([second.id, third.id]);
        expect(idsOf(open)).toEqual([first.id, third.id]);
      }),
    );

    it.effect("lists credentials that were asked for and answered, the last ones first", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const first = yield* add(placeIn(threadId, "a"), CREDENTIAL, { _tag: "Declined" });
        const second = yield* add(placeIn(threadId, "b"), CREDENTIAL, { _tag: "Given", ref: credentialRefOf("shop") });
        yield* add(placeIn(threadId, "c"), CREDENTIAL);
        yield* add(placeIn(threadId, "d"), VISIT, { _tag: "Visited" });
        const mine = (yield* store.credentialsAsked).filter((one) => one.threadId === threadId);
        expect(idsOf(mine)).toEqual([second.id, first.id]);
      }),
    );

    it.effect(
      "knows the last word on each action in all of a work, where that is a no of the person or an approver",
      () =>
        Effect.gen(function* () {
          const [store, ground] = [yield* RequestStore, yield* RequestGround];
          const root = yield* started;
          const child = yield* ground.thread({ parentId: root });
          const begun = yield* ground.thread({ startedBy: child });
          const beside = yield* ground.thread({ startedBy: root });
          const stranger = yield* started;
          let asked = 0;
          const open = (threadId: ThreadId, ask: Ask) => add(placeIn(threadId, `asked ${(asked += 1)}`), ask);
          const say = Effect.fnUntraced(function* (threadId: ThreadId, target: string, answer: Answer) {
            const { id } = yield* open(threadId, { ...approvalOf(target), about: `About ${target}` });
            yield* store.answer(id, answer);
          });
          const [no, yes] = [{ _tag: "Declined" }, { _tag: "Approved" }] as const;
          const byProgram = { access: "Harbour" };

          // Asked before all others, and answered after them.
          const { id: late } = yield* open(root, approvalOf("late"));
          yield* say(child, "tea", no);
          yield* say(beside, "tea", yes);
          yield* say(root, "coffee", yes);
          yield* say(begun, "coffee", { ...no, note: "Not before Monday" });
          yield* say(child, "sugar", no);
          yield* say(child, "sugar", { ...yes, ...byProgram });
          yield* say(root, "milk", { ...no, ...byProgram });
          yield* say(beside, "cake", { ...no, approver: { name: "Judge", reason: "you wanted none" } });
          yield* say(stranger, "tea", no);
          yield* open(root, approvalOf("open"));
          yield* add(placeIn(root, "visit"), VISIT, no);
          yield* store.answer(late, no);

          const heard = yield* store.declined(begun);
          const others = yield* Effect.forEach([root, child, beside], store.declined);
          expect(heard).toMatchObject([
            {
              action: { kind: "credential.use", target: "coffee", detail: "" },
              about: "About coffee",
              answer: { _tag: "Declined", note: "Not before Monday" },
            },
            { action: { target: "sugar" }, answer: no },
            { action: { target: "cake" }, answer: { approver: { name: "Judge" } } },
            { action: { target: "late" }, about: null },
          ]);
          expect(others).toEqual([heard, heard, heard]);
          expect((yield* store.declined(stranger)).map(({ action }) => action.target)).toEqual(["tea"]);
        }),
    );

    it.effect("knows what the person has allowed for once in some threads, since a time and no more than so many", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const [one, other, stranger] = [yield* started, yield* started, yield* started];
        const longer = {
          things: [{ _tag: "Own", what: "commands" }],
          place: { _tag: "Thread" },
          lasting: { _tag: "Good" },
        } as const;
        yield* said(one, "tea", { _tag: "Approved" });
        yield* said(other, "coffee", { _tag: "Approved" });
        yield* said(one, "sugar", { _tag: "Declined" });
        yield* said(one, "milk", { _tag: "Approved", longer });
        yield* said(one, "salt", { _tag: "Approved", access: "Harbour" });
        yield* said(one, "cake", { _tag: "Approved", approver: { name: "Judge", reason: "you asked" } });
        yield* said(stranger, "tea", { _tag: "Approved" });
        const targets = (since: number, most: number) =>
          Effect.map(store.allowedOnce([one, other], since, most), (all) => all.map(({ action }) => action.target));
        expect(yield* targets(0, 9)).toEqual(["tea", "coffee"]);
        expect(yield* targets(0, 1)).toEqual(["coffee"]);
        expect(yield* targets(Number.MAX_SAFE_INTEGER / 1000, 9)).toEqual([]);
      }),
    );

    it.effect("hands one that is open to another call, as the same one", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const place = placeIn(yield* started);
        const { id } = yield* add(place, questions());
        const next = CallId.make("next");
        const isMoved = yield* store.move(place, next);
        yield* store.answer(id, { _tag: "YouDecide" });
        const again = yield* store.move({ ...place, callId: next }, place.callId);
        expect([isMoved, again]).toEqual([true, false]);
        expect(yield* store.at(place)).toBeUndefined();
        expect(yield* store.at({ ...place, callId: next })).toMatchObject({ id, callId: next });
      }),
    );

    it.effect("takes back what a call and its script asked: questions are still shown, and all else is gone", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const asked = yield* add(placeIn(threadId, "a"), questions());
        yield* add(placeIn(threadId, "b"), VISIT);
        const answered = yield* add(placeIn(threadId, "c"), VISIT, { _tag: "Visited" });
        yield* add(placeIn(threadId, "a", "call/1"), VISIT);
        const beside = yield* add(placeIn(threadId, "a", "call-2"), VISIT);
        yield* store.withdraw({ _tag: "Call", threadId, callId: CallId.make("call") }, "stop");
        const left = yield* store.ofThread(threadId);
        yield* store.withdraw({ _tag: "Place", place: placeIn(threadId, "a", "call-2") }, "agent");
        expect(idsOf(left)).toEqual([asked.id, answered.id, beside.id]);
        expect(left.map(({ answer }) => answer)).toEqual([
          { _tag: "Withdrawn", by: "stop" },
          { _tag: "Visited" },
          null,
        ]);
        expect(idsOf(yield* store.ofThread(threadId))).toEqual([asked.id, answered.id]);
      }),
    );

    it.effect("keeps open what an agent went on without, and says once that it was answered since", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const [one, two] = [placeIn(threadId, "a"), placeIn(threadId, "b")];
        const { id } = yield* add(one, approvalOf("shop", "It is a lot of money"), null, "a mark");
        const { id: other } = yield* add(two, approvalOf("bank"));
        const mine = Effect.map(store.untold, (all) => all.filter(({ request }) => request.threadId === threadId));
        yield* store.answer(other, { _tag: "Approved" });
        const left = [yield* store.leave(one), yield* store.leave(one), yield* store.leave(two)];
        expect(left).toEqual([true, false, false]);
        expect(yield* store.at(one)).toMatchObject({ id, answer: null, leftAt: expect.any(Number) });
        expect(yield* store.at(two)).not.toHaveProperty("leftAt");
        expect(yield* store.leftIn(threadId)).toMatchObject([
          { request: { id }, answeredAt: null, usedBy: null, mark: "a mark" },
        ]);
        // Its call is over, and it stays.
        yield* store.withdraw({ _tag: "Call", threadId, callId: CallId.make("call") }, "stop");
        expect(yield* mine).toEqual([]);
        expect(yield* store.use(id, CallId.make("early"))).toBe(false);

        yield* store.answer(id, { _tag: "Approved" });
        expect(yield* mine).toMatchObject([{ request: { id }, answeredAt: expect.any(Number) }]);
        // Only one server tells it.
        expect([yield* store.setTold(id), yield* store.setTold(id)]).toEqual([true, false]);
        expect(yield* mine).toEqual([]);
        // A yes is for one call, however often that runs.
        const used = [
          yield* store.use(id, CallId.make("next")),
          yield* store.use(id, CallId.make("next")),
          yield* store.use(id, CallId.make("another")),
          yield* store.use(other, CallId.make("another")),
        ];
        expect(used).toEqual([true, true, false, false]);
        expect(yield* store.leftIn(threadId)).toMatchObject([{ request: { id }, usedBy: "next" }]);
      }),
    );

    it.effect("knows who stood behind it, and gets its mark where one from before there were any has none", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const place = placeIn(threadId);
        const [ask, behind] = [approvalOf("shop"), ["anna"]];
        yield* store.add(place, { ask, answer: null });
        expect(yield* store.add(place, { ask, answer: null, mark: "a mark", behind })).toBe(false);
        yield* store.add(place, { ask, answer: null, mark: "another", behind: [] });
        yield* store.leave(place);
        expect(yield* store.leftIn(threadId)).toMatchObject([{ mark: "a mark", behind: ["anna"] }]);
      }),
    );

    it.effect("says until when its agent waits, as long as it does", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const place = placeIn(yield* started);
        yield* store.add(place, { ask: approvalOf("shop"), answer: null, goesOnAfter: 120_000 });
        const at = Effect.flatMap(store.at(place), Effect.fromNullishOr);
        const { createdAt, goesOnAt = 0 } = yield* at;
        expect(Math.round(goesOnAt - createdAt)).toBe(120_000);
        yield* store.setGoesOnAfter(place, 600_123);
        expect(Math.round(((yield* at).goesOnAt ?? 0) - createdAt)).toBe(600_123);
        yield* store.setGoesOnAfter(place, undefined);
        expect(yield* at).not.toHaveProperty("goesOnAt");
        yield* store.setGoesOnAfter(place, 600_000);
        // Somebody may have had it wait longer since the agent looked.
        expect(yield* store.leave(place)).toBe(false);
        expect(yield* at).not.toHaveProperty("leftAt");
        yield* store.setGoesOnAfter(place, 0);
        expect(yield* store.leave(place)).toBe(true);
        expect(yield* at).not.toHaveProperty("goesOnAt");
      }),
    );

    it.effect("has the time of one stand still, and counts what of it was before only once", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const place = placeIn(yield* started);
        yield* store.add(place, { ask: approvalOf("shop"), answer: null, goesOnAfter: 120_000 });
        const at = Effect.flatMap(store.at(place), Effect.fromNullishOr);
        const { id, createdAt } = yield* at;
        const more = Effect.map(at, ({ goesOnAt = 0, held }) => ({
          goesOnAfter: Math.round(goesOnAt - createdAt),
          lasted: Math.round(held?.lasted ?? 0),
          until: held?.until ?? 0,
        }));
        yield* store.hold(id, 60_000);
        const first = yield* more;
        expect(first).toMatchObject({ goesOnAfter: 180_000, lasted: 60_000 });
        yield* store.hold(id, 60_000);
        const second = yield* more;
        const longer = second.until - first.until;
        // The clock of the database goes on between the two, and that of a test stands.
        expect(longer).toBeLessThan(30_000);
        expect(Math.abs(second.lasted - 60_000 - longer)).toBeLessThanOrEqual(2);
        expect(Math.abs(second.goesOnAfter - 180_000 - longer)).toBeLessThanOrEqual(2);
        // One that says less takes nothing back.
        yield* store.hold(id, 1000);
        expect(yield* more).toEqual(second);
        // It stays counted as settings change.
        yield* store.setGoesOnAfter(place, 600_000);
        expect(Math.abs((yield* more).goesOnAfter - 600_000 - second.lasted)).toBeLessThanOrEqual(2);
        yield* store.setGoesOnAfter(place, -second.lasted);
        yield* store.leave(place);
        yield* store.hold(id, 90_000);
        expect(yield* at).not.toHaveProperty("goesOnAt");
        expect(yield* at).not.toHaveProperty("held");
      }),
    );

    it.effect("holds nothing that waits for as long as it takes, or has its answer", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const place = placeIn(threadId, "a");
        const { id } = yield* add(place, approvalOf("shop"));
        yield* store.hold(id, 60_000);
        expect(yield* store.at(place)).not.toHaveProperty("held");
        expect(yield* store.at(place)).not.toHaveProperty("goesOnAt");
        const answered = placeIn(threadId, "b");
        yield* store.add(answered, { ask: approvalOf("pier"), answer: null, goesOnAfter: 120_000 });
        const other = yield* Effect.flatMap(store.at(answered), Effect.fromNullishOr);
        yield* store.answer(other.id, { _tag: "Declined" });
        yield* store.hold(other.id, 60_000);
        expect(yield* store.at(answered)).not.toHaveProperty("held");
      }),
    );

    it.effect("takes an answer for one that was left from the call that asks it again, unless somebody was first", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const threadId = yield* started;
        const place = placeIn(threadId, "a");
        const { id } = yield* add(place, approvalOf("shop"));
        const again = CallId.make("again");
        const early = yield* store.answerLeft(id, { _tag: "Approved" }, again);
        yield* store.leave(place);
        const came = [
          yield* store.answerLeft(id, { _tag: "Approved" }, again),
          yield* store.answerLeft(id, { _tag: "Declined" }, again),
        ];
        expect([early, ...came]).toEqual([false, true, false]);
        expect(yield* store.at(place)).toMatchObject({ answer: { _tag: "Approved" } });
        expect(yield* store.use(id, CallId.make("another"))).toBe(false);
        // Who asked has heard it already.
        expect((yield* store.untold).some(({ request }) => request.id === id)).toBe(false);
      }),
    );

    it.effect("knows what is asked in all of a work, and takes back what a stopped thread had gone on without", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* RequestStore, yield* RequestGround];
        const root = yield* started;
        const child = yield* ground.thread({ parentId: root });
        const begun = yield* ground.thread({ startedBy: child });
        const stranger = yield* started;
        const settled = yield* ground.thread({ isSettled: true });
        for (const threadId of [root, child, begun, stranger, settled]) {
          yield* add(placeIn(threadId, "left"), approvalOf("shop"));
          yield* store.leave(placeIn(threadId, "left"));
          yield* add(placeIn(threadId, "open"), approvalOf("bank"));
          yield* add(placeIn(threadId, "visit"), VISIT);
          yield* said(threadId, "answered", { _tag: "Declined" });
        }
        const openOf = (id: ThreadId) =>
          Effect.map(store.openInWork(id), (all) => all.map((one) => [one.threadId, one.action.target, one.isLeft]));
        const all = [root, child, begun].flatMap((id) => [
          [id, "shop", true],
          [id, "bank", false],
        ]);
        expect(yield* openOf(begun)).toEqual(all);
        expect(yield* openOf(root)).toEqual(all);
        const late = placeIn(child, "late");
        const { id: given } = yield* add(late, approvalOf("pier"));
        yield* store.leave(late);
        yield* store.answer(given, { _tag: "Approved" });
        yield* store.withdraw({ _tag: "Left", threadId: root }, "stop");
        // Nor is one that came just before good for anything, or told.
        expect(yield* store.use(given, CallId.make("next"))).toBe(false);
        expect((yield* store.untold).filter(({ request }) => request.id === given)).toEqual([]);
        expect((yield* store.get(given))?.answer).toEqual({ _tag: "Approved" });
        expect((yield* openOf(root)).filter(([, , isLeft]) => isLeft)).toEqual([[begun, "shop", true]]);
        yield* store.withdraw({ _tag: "Settled" }, "stop");
        expect(yield* openOf(settled)).toEqual([[settled, "bank", false]]);
        expect(yield* openOf(stranger)).toHaveLength(2);
      }),
    );

    it.effect("takes back questions in settled projects that no agent waits for", () =>
      Effect.gen(function* () {
        const [store, ground] = [yield* RequestStore, yield* RequestGround];
        const [threadId, settled] = [yield* started, yield* ground.thread({ isSettled: true })];
        const aside = questions({ isAwaited: false });
        yield* Effect.forEach([threadId, settled], (id) =>
          Effect.all([add(placeIn(id, "a"), aside), add(placeIn(id, "b"), questions()), add(placeIn(id, "c"), VISIT)]),
        );
        yield* store.withdraw({ _tag: "Settled" }, "stop");
        const answersIn = (id: ThreadId) =>
          Effect.map(store.ofThread(id), (all) => all.map(({ answer }) => answer?._tag ?? null));
        expect(yield* answersIn(threadId)).toEqual([null, null, null]);
        expect(yield* answersIn(settled)).toEqual(["Withdrawn", null, null]);
      }),
    );

    it.effect("shows a zero in a text as a sign, and takes it for the same", () =>
      Effect.gen(function* () {
        const store = yield* RequestStore;
        const place = placeIn(yield* started);
        const odd = { ...VISIT, message: "Sign\u0000 in" };
        const { id, ask } = yield* add(place, odd);
        yield* store.answer(id, { _tag: "Declined", note: "No\u0000" });
        expect(ask).toMatchObject({ message: "Sign\u2400 in" });
        expect(yield* store.isSame(place, odd)).toBe(true);
        expect((yield* store.at(place))?.answer).toMatchObject({ note: "No\u2400" });
      }),
    );
  });
};
