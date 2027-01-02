import { CallResumes, CallStop, CallWaits } from "@loft/engine/Tool";
import { NotFound, Rejected } from "@loft/domain/error";
import * as Request from "@loft/domain/Request";
import type { Answer, Ask, QuestionsAsk, RequestId } from "@loft/domain/Request";
import type { CallId } from "@loft/domain/CallId";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as SqlClient from "effect/sql/SqlClient";

import { query } from "@loft/database/statements";
import { makeAtomically, orDieAway } from "@loft/database/Store";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { Projects } from "../projects/Projects.ts";
import { Ceilings } from "../threads/Ceilings.ts";
import { RequestStore } from "./RequestStore.ts";
import type { Unwanted, RequestPlace } from "./RequestStore.ts";
import { RequestStoreLive } from "./RequestStoreLive.ts";
import { ONLY_SIGNED_IN, Requests } from "./Requests.ts";
import type { Before, NewRequest, LeaveRequest } from "./Requests.ts";
import { HELD_FOR, LATE_YES_LASTS } from "./patience.ts";
import { SaidByHand } from "./SaidByHand.ts";
import { SaidByHandLive } from "./SaidByHandLive.ts";

/** A timer may not be longer than some weeks, so who waits for a time that is far off looks again meanwhile. */
const LONGEST_SLEEP = Duration.days(1);

/** The database may give it back a millisecond off, and is not to be told of that again and again. */
const isOther = (one: number | undefined, other: number | undefined): boolean =>
  one === undefined || other === undefined ? one !== other : Math.abs(one - other) > 1;

/** Only questions are over without an answer. */
const answerIn = (ending: Request.Ending | undefined): Request.Answer | undefined =>
  ending?._tag === "Withdrawn" ? undefined : ending;

export const makeRequests = Effect.fn("makeRequests")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const ceilings = yield* Ceilings;
  const byHand = yield* SaidByHand;
  const projects = yield* Projects;
  const threads = yield* ThreadStore;
  const store = yield* RequestStore;
  const atomically = yield* makeAtomically();
  /** Says that some were answered. Which and what with is always read from the database. */
  const answered = yield* PubSub.unbounded<void>();

  const get = Effect.fnUntraced(function* (id: Request.RequestId) {
    return (yield* query(store.get(id))) ?? (yield* new NotFound({ entity: "Request", id }));
  });

  const withdraw = (which: Unwanted, by: Request.Withdrawn["by"]) => query(store.withdraw(which, by));

  const asking = Effect.fn("Requests.ask")(function* (
    { threadId, callId, key, ask, mark }: NewRequest & { readonly mark?: string },
    before?: Before,
    patience: (risk: Request.Risk) => Effect.Effect<Duration.Duration | undefined> = () => Effect.undefined,
  ) {
    const resumes = yield* CallResumes;
    const waits = yield* CallWaits;
    const stop = yield* CallStop;
    const mine = { threadId, callId, key };
    return yield* Effect.gen(function* () {
      // Before the row is read, so no answer comes in between.
      const subscription = yield* PubSub.subscribe(answered);
      const isKnown = before !== undefined && (yield* query(store.isSame(mine, ask)));
      const first = before === undefined || isKnown ? undefined : yield* before;
      const { unsure, risk } = first?._tag === "Unsure" ? first : {};
      const whole =
        ask._tag === "Approval" && ask.asked !== undefined
          ? {
              ...ask,
              asked: {
                ...ask.asked,
                ...(unsure === undefined ? {} : { unsure }),
                ...(risk === undefined ? {} : { risk }),
              },
            }
          : ask;
      const answer = first?._tag === "Answered" ? first.answer : null;
      // Here for all that is asked, so that no kind of question can leave out who had it asked.
      const ceiling = yield* ceilings.of({ threadId, callId });
      const lastsFor = Effect.fnUntraced(function* (asked: Request.Ask) {
        const lasts = asked._tag === "Approval" ? yield* patience(asked.asked?.risk ?? "great") : undefined;
        return lasts === undefined ? undefined : Duration.toMillis(lasts);
      });
      const goesOnAfter = answer === null ? yield* lastsFor(whole) : undefined;
      const behind = mark === undefined ? undefined : yield* ceilings.behind({ threadId, callId });
      // Together: a question in a settled thread would be found by nobody. It is shown in the thread that started a
      // subagent too.
      yield* Effect.gen(function* () {
        if (ask._tag === "Approval" || ask._tag === "Install") {
          // A call that runs again after a restart may be about something else by now: a yes is for what was shown.
          yield* store.forgetOther(mine, ask);
        }
        const isAdded = yield* store.add(mine, {
          ask: whole,
          answer,
          mark,
          behind,
          goesOnAfter,
          ...(ceiling === undefined ? {} : { programs: ceiling.programs }),
        });
        // One that nobody waits for brings nothing back that a person has put aside.
        if (isAdded && answer === null && Request.isAwaited({ ask })) {
          yield* threads.openWithParent(threadId);
        }
      }).pipe(atomically, orDieAway);
      for (;;) {
        const request = yield* query(store.at(mine));
        if (request?.leftAt !== undefined) {
          // The call runs again after a restart. What was answered since is for `again` to give.
          return { _tag: "Left" as const, request };
        }
        const given = request?.answer ?? null;
        if (given !== null) {
          return given;
        }
        const lasts = request === undefined ? undefined : yield* lastsFor(request.ask);
        const until =
          request?.ask._tag === "Questions"
            ? request.ask.until
            : request === undefined || lasts === undefined
              ? undefined
              : request.createdAt + lasts + (request.held?.lasted ?? 0);
        if (request?.ask._tag === "Approval" && isOther(request.goesOnAt, until)) {
          // Settings have changed since, and the person is shown for how long.
          yield* query(store.setGoesOnAfter(mine, lasts));
          continue;
        }
        const left = until === undefined ? undefined : until - (yield* Clock.currentTimeMillis);
        if (left !== undefined && left <= 0) {
          if (request?.ask._tag !== "Approval") {
            yield* withdraw({ _tag: "Place", place: mine }, "time");
            continue;
          }
          if (yield* query(store.leave(mine))) {
            return { _tag: "Left" as const, request };
          }
          continue;
        }
        // It may be another one's: few wait at once, so all look.
        yield* left === undefined
          ? PubSub.take(subscription)
          : Effect.timeoutOption(PubSub.take(subscription), Duration.min(Duration.millis(left), LONGEST_SLEEP));
      }
    }).pipe(
      Effect.scoped,
      Effect.onInterrupt(() =>
        resumes() ? Effect.void : withdraw({ _tag: "Place", place: mine }, stop.isByAgent() ? "agent" : "stop"),
      ),
      waits,
    );
  });

  const look = Effect.asVoid(PubSub.publish(answered, undefined));
  /** Without patience it is never left. */
  const notLeft = Effect.fnUntraced(function* (ending: Request.Ending | { readonly _tag: "Left" }) {
    return ending._tag === "Left" ? yield* Effect.die(new Error("It was left without patience")) : ending;
  });

  /** Within a transaction: who waits is told once that is over. */
  const write = Effect.fnUntraced(function* (id: Request.RequestId, answer: Request.Answer) {
    const { threadId } = yield* get(id);
    const came = yield* query(store.answer(id, answer));
    yield* came === "first" ? projects.comeBack(threadId) : Effect.void;
    yield* sql.afterCommit(look);
    return came;
  });

  const askInRequests = Effect.fnUntraced(function* (request: NewRequest<Exclude<Ask, QuestionsAsk>>, before?: Before) {
    return yield* asking(request, before).pipe(
      Effect.flatMap(notLeft),
      Effect.map(answerIn),
      Effect.flatMap(Effect.fromNullishOr),
      Effect.orDie,
    );
  });

  const askForLeave: Requests["Service"]["askForLeave"] = Effect.fnUntraced(function* (request, { before, patience }) {
    const ending = yield* asking(request, before, patience);
    return ending._tag === "Left" ? ending : yield* Effect.orDie(Effect.fromNullishOr(answerIn(ending)));
  });

  const askQuestions = Effect.fn("Requests.askQuestions")((request: NewRequest<QuestionsAsk>) =>
    Effect.flatMap(asking(request), notLeft),
  );

  const again = Effect.fn("Requests.again")(function* ({ threadId, callId, ask, mark }: Omit<LeaveRequest, "key">) {
    const now = yield* Clock.currentTimeMillis;
    const behind = yield* ceilings.behind({ threadId, callId });
    const same = (yield* query(store.leftIn(threadId))).filter(
      (one) =>
        one.mark === mark &&
        Request.isSameLeave(one.request.ask, ask) &&
        behind.every((id) => one.behind?.includes(id) === true),
    );
    for (const { request, answeredAt, usedBy } of same) {
      const isGood =
        usedBy === callId ||
        (usedBy === null && answeredAt !== null && now - answeredAt < Duration.toMillis(LATE_YES_LASTS));
      // What was said for longer is a rule, which the person may have taken back. That of a turn went with it.
      const isRule = request.answer?._tag === "Approved" && (request.answer.longer?.lasting._tag ?? "Turn") !== "Turn";
      if (request.answer?._tag === "Approved" && !isRule && isGood && (yield* query(store.use(request.id, callId)))) {
        return { _tag: "Allowed" as const, answer: request.answer };
      }
    }
    const open = same.findLast(({ request }) => request.answer === null);
    return open === undefined ? undefined : { _tag: "Open" as const, request: open.request };
  });

  const answerAgain = Effect.fn("Requests.answerAgain")((id: RequestId, answer: Answer, callId: CallId) =>
    query(store.answerLeft(id, answer, callId)),
  );

  const openInWork: Requests["Service"]["openInWork"] = Effect.fn("Requests.openInWork")((id) =>
    query(store.openInWork(id)),
  );

  const dropLeft: Requests["Service"]["dropLeft"] = Effect.fn("Requests.dropLeft")((threadId) =>
    withdraw({ _tag: "Left", threadId }, "stop"),
  );

  const forgetLeft: Requests["Service"]["forgetLeft"] = Effect.fn("Requests.forgetLeft")(function* (id, isShown) {
    for (const { request } of yield* query(store.leftIn(id))) {
      yield* (yield* isShown(request.callId)) ? Effect.void : withdraw({ _tag: "One", id: request.id }, "stop");
    }
  });

  const handOn = Effect.fn("Requests.handOn")((place: RequestPlace, callId: CallId) =>
    query(store.move(place, callId)),
  );

  const answeredInRequests = Effect.fn("Requests.answered")(function* (place: RequestPlace) {
    return answerIn((yield* query(store.at(place)))?.answer ?? undefined) ?? null;
  });

  const credentialsAsked = query(store.credentialsAsked);

  const open = query(store.open);

  const ofThread: Requests["Service"]["ofThread"] = Effect.fn("Requests.ofThread")((id) => query(store.ofThread(id)));

  const declined: Requests["Service"]["declined"] = Effect.fn("Requests.declined")((id) => query(store.declined(id)));

  const allowedOnce: Requests["Service"]["allowedOnce"] = Effect.fn("Requests.allowedOnce")((ids, since, most) =>
    query(store.allowedOnce(ids, since, most)),
  );

  const conclude: Requests["Service"]["conclude"] = Effect.fn("Requests.conclude")(
    function* (id, ending) {
      const { answer: before } = yield* get(id);
      yield* before === null ? write(id, ending) : query(store.amend(id, ending));
    },
    (effect) => orDieAway(atomically(effect)),
  );

  const answerInRequests = Effect.fn("Requests.answer")(
    function* (id: RequestId, answer: Answer) {
      const request = yield* get(id);
      const problem = Request.problemWithAnswer(request.ask, answer, request.programs);
      if (problem !== undefined) {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: problem });
      }
      if (request.ask._tag === "Change" && answer._tag !== "Declined") {
        return yield* new Rejected({ reason: { _tag: "Invalid" }, detail: ONLY_SIGNED_IN });
      }
      const came = yield* write(id, answer);
      // Only once it counts itself: a late yes changes nothing for the others. Those look again at what they ask.
      if (came === "first" && (answer._tag === "Approved" || answer._tag === "Declined") && answer.longer) {
        yield* byHand.say(request, answer.longer, answer._tag === "Approved" ? "allow" : "never");
      }
      if (came === "late") {
        // Its agent may also have been stopped just now.
        const { answer: first } = yield* get(id);
        return yield* new Rejected({
          reason: { _tag: "Answered" },
          detail:
            first?._tag === "Withdrawn"
              ? "The agent is no longer waiting for an answer"
              : "This was already answered, and the first answer counts",
        });
      }
      return undefined;
    },
    (effect) => orDieAway(atomically(effect)),
  );

  const hold = Effect.fn("Requests.hold")((id: RequestId) => query(store.hold(id, Duration.toMillis(HELD_FOR))));

  const settle = Effect.andThen(withdraw({ _tag: "Settled" }, "stop"), look);

  const callEnded: Requests["Service"]["callEnded"] = Effect.fn("Requests.callEnded")((threadId, callId) =>
    withdraw({ _tag: "Call", threadId, callId }, "stop"),
  );

  return Requests.of({
    ask: askInRequests,
    askForLeave,
    askQuestions,
    again,
    answerAgain,
    openInWork,
    dropLeft,
    forgetLeft,
    look,
    get,
    handOn,
    answered: answeredInRequests,
    credentialsAsked,
    open,
    ofThread,
    declined,
    allowedOnce,
    conclude,
    answer: answerInRequests,
    hold,
    settle,
    callEnded,
  });
});

export const RequestsLive = Layer.effect(Requests, makeRequests()).pipe(
  Layer.provide([RequestStoreLive, ThreadStoreLive, SaidByHandLive]),
);
