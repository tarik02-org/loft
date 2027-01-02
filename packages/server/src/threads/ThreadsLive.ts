import { oncePerMoment } from "@loft/database/Moment";
import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { AgentStoreLive } from "../agents/AgentStoreLive.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { MarkStoreLive } from "../history/MarkStoreLive.ts";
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
import { makeHoldingLevels } from "./holdingLevels.ts";
import { makeOneThread } from "./oneThread.ts";
import { makeQueueing } from "./queueing.ts";
import { makeResting } from "./resting.ts";
import { makeTelling } from "./telling.ts";
import { Threads } from "./Threads.ts";
import { makeSentMark } from "./sentMark.ts";
import { makeFallingBack } from "./fallingBack.ts";
import { makeUpdate } from "./updating.ts";

export const makeThreads = Effect.fn("makeThreads")(function* () {
  const store = yield* ThreadStore;
  const marks = yield* MarkStore;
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
    holdLevels: yield* makeHoldingLevels(),
    ...(yield* makeUpdate),
    ...(yield* makeFallingBack),
    ...(yield* makeBeginning),
    ...(yield* makeBranching),
    ...(yield* makeResting),
    ...queueing,
    ...(yield* makeTelling),
    ...(yield* makeHandingOut),
    begunWork: yield* makeBegunWork,
    markOfTurn: (id) => Effect.map(turnOnce(id), ({ mark }) => mark),
    markSent: (sender, to) => sentMark(sender, to),
    setup: Effect.fn("Threads.setup")(function* (id) {
      return (yield* ask(store.setup(id)))?.setup ?? null;
    }),
  });
});

export const ThreadsLive = Layer.effect(Threads, makeThreads()).pipe(
  Layer.provide(Layer.mergeAll(MissedStoreLive, MentionedLive, HappeningStoreLive)),
  Layer.provideMerge(Layer.mergeAll(AgentStoreLive, ThreadStoreLive, ThreadInboxLive, MarkStoreLive)),
);
