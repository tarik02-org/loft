import { oncePerMoment } from "@loft/database/Moment";
import { ask } from "@loft/database/Store";
import { AT_HAND } from "@loft/domain/Thread";
import type { ThreadId } from "@loft/domain/Thread";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { History } from "../history/History.ts";
import { placeParty } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
import { ThreadInbox } from "../history/ThreadInbox.ts";
import { ThreadInboxLive } from "../history/ThreadInboxLive.ts";
import { ThreadStore } from "../history/ThreadStore.ts";
import { ThreadStoreLive } from "../history/ThreadStoreLive.ts";
import { makeBeginning } from "./beginning.ts";
import { makeBegunWork } from "./begunWork.ts";
import { makeBranching } from "./branching.ts";
import { makeHandingOut } from "./handingOut.ts";
import { HappeningStoreLive } from "./HappeningStoreLive.ts";
import { MentionedLive } from "./MentionedLive.ts";
import { MissedStoreLive } from "./MissedStoreLive.ts";
import { makeOneThread } from "./oneThread.ts";
import { makeQueueing } from "./queueing.ts";
import { makeResting } from "./resting.ts";
import { makeTelling } from "./telling.ts";
import { Threads } from "./Threads.ts";
import { makeSentMark } from "./sentMark.ts";
import { makeFallingBack } from "./fallingBack.ts";
import { makeUpdate } from "./updating.ts";

const monthAgo = Effect.map(Clock.currentTimeMillis, (now) => now - AT_HAND);

export const makeThreads = Effect.fn("makeThreads")(function* () {
  const store = yield* ThreadStore;
  const marks = yield* MarkStore;
  const inbox = yield* ThreadInbox;
  const history = yield* History;
  const { get, meta } = yield* makeOneThread;
  const sentMark = yield* makeSentMark;
  const { queueIfFull: _within, ...queueing } = yield* makeQueueing;
  /** As an agent is told of its places and is given its tools. What it then does is decided by `MarkStore.of`. */
  const turnOnce = oncePerMoment((id: ThreadId) => Effect.map(ask(marks.next(id)), (mark) => ({ mark })));

  return Threads.of({
    get,
    meta,
    workFrom: Effect.fn("Threads.workFrom")(function* (id) {
      let last = yield* meta(id);
      const all = [last];
      for (let next = last.parent ?? last.startedBy; next !== null; next = last.parent ?? last.startedBy) {
        last = yield* meta(next.threadId);
        all.push(last);
      }
      return all;
    }),
    ...(yield* makeUpdate),
    ...(yield* makeFallingBack),
    ...(yield* makeBeginning),
    ...(yield* makeBranching),
    ...(yield* makeResting),
    ...queueing,
    ...(yield* makeTelling),
    ...(yield* makeHandingOut),
    takeBack: (id, place) => ask(inbox.takeBack(id, placeParty(id, place).id)),
    list: ask(store.list),
    some: (ids) => ask(store.some(ids)),
    atHand: Effect.flatMap(monthAgo, (since) => ask(store.atHand(since))),
    older: Effect.flatMap(monthAgo, (since) => ask(store.older(since))),
    ofProject: (id) => ask(store.ofProject(id)),
    around: (id) => ask(store.around(id)),
    itemsAfter: history.itemsAfter,
    itemsAround: (id, position, reach) => history.itemsAround(id, position, reach, { anyVersion: true }),
    questions: (id) => ask(inbox.questions(id)),
    unanswered: (id) => ask(inbox.unanswered(id)),
    settle: (question) => ask(inbox.settle(question.id)),
    letGoOf: (id, script, isStopped) => ask(inbox.letGoOf(id, script, isStopped)),
    isAsking: (id) => ask(inbox.isAsking(id)),
    withhold: (id, key) => Effect.asVoid(ask(inbox.withhold(id, key))),
    lastTask: (id) => ask(inbox.lastTask(id)),
    startedBy: (id) => ask(store.startedBy(id)),
    begunWork: yield* makeBegunWork,
    children: (id) => ask(store.children(id)),
    pending: (id) => Effect.map(ask(inbox.waiting(id)), ({ fitting }) => fitting),
    markOfTurn: (id) => Effect.map(turnOnce(id), ({ mark }) => mark),
    goingTurn: (id) => ask(marks.going(id)),
    part: (messageIds) => (messageIds.length === 0 ? Effect.void : ask(inbox.part(messageIds))),
    wokeAt: (id, after, most) => ask(inbox.wokeAt(id, after, most)),
    setWoke: (messageId) => Effect.flatMap(Clock.currentTimeMillis, (now) => ask(inbox.setWoke(messageId, now))),
    attachNotes: (id, notes) => ask(inbox.attachNotes(id, notes)),
    toldWith: (messageId) => ask(inbox.toldWith(messageId)),
    hold: (id) => ask(inbox.hold(id)),
    markSent: (sender, to) => sentMark(sender, to),
    wasSent: (id, key) => ask(inbox.has(id, key)),
    delivered: (messageId) => ask(inbox.setDelivered(messageId)),
    giveBack: (id, messageId) => ask(inbox.giveBack(id, messageId)),
    setup: Effect.fn("Threads.setup")(function* (id) {
      return (yield* ask(store.setup(id)))?.setup ?? null;
    }),
    unfinished: ask(store.unfinished),
    workOf: (id) => ask(store.workOf(id)),
    leftBehind: (server) => ask(store.leftBehind(server)),
  });
});

export const ThreadsLive = Layer.effect(Threads, makeThreads()).pipe(
  Layer.provide(
    Layer.mergeAll(ThreadStoreLive, ThreadInboxLive, MarkStoreLive, MissedStoreLive, MentionedLive, HappeningStoreLive),
  ),
);
