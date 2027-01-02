import { ask as askStore } from "@loft/database/Store";
import type { CallId } from "@loft/domain/CallId";
import type { Request } from "@loft/domain/Request";
import { isWaitedFor } from "@loft/domain/Request";
import { wakeLimitsIn } from "@loft/domain/Settings";
import { inLine } from "@loft/domain/setOff";
import { modelWaitOf } from "@loft/domain/Thread";
import type * as Thread from "@loft/domain/Thread";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Excerpt from "@loft/utils/Excerpt";
import * as Iso from "@loft/utils/Iso";
import * as Plural from "@loft/utils/Plural";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import { Requests } from "../access/Requests.ts";
import { allowedFrom, HOUR } from "../events/wakeLimits.ts";
import { History } from "../history/History.ts";
import { canJoin } from "../history/Mark.ts";
import { MarkStore } from "../history/MarkStore.ts";
import { pending, ThreadInbox } from "../history/ThreadInbox.ts";
import type { ThreadMeta } from "../history/ThreadStore.ts";
import { Projects } from "../projects/Projects.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { mayLeave } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";
import { WITH_NEWS } from "./longWaits.ts";
import { LAST_TURN, openCallsIn } from "./openCalls.ts";

const LONGEST_QUESTION = 200;

/** A call that an agent waits for, by whether it goes on without it for the message. */
export interface CallInTheWay {
  readonly name: string;
  /** In milliseconds since the epoch. */
  readonly since: number;
  /** `unknown` where another server runs it. */
  readonly goesOnWithout: boolean | "unknown";
  /** The person has to answer it first: with what they are asked, if that is told. */
  readonly asks?: string | true | undefined;
}

/** Of a thread at work: when its agent reads what is sent now. */
export function whileAtWork(
  calls: ReadonlyArray<CallInTheWay>,
  { isHeardAtOnce, now }: { readonly isHeardAtOnce: boolean; readonly now: number },
): string {
  const long = (since: number) => {
    const time = Elapsed.since(since, now);
    return time === "now" ? undefined : time;
  };
  const asking = calls.find(({ goesOnWithout, asks }) => asks !== undefined && goesOnWithout === false);
  if (asking !== undefined) {
    const what =
      typeof asking.asks === "string"
        ? `for the person to answer ${inLine(Excerpt.start(asking.asks, LONGEST_QUESTION))}`
        : `for what the person says to its \`${asking.name}\``;
    return `It waits ${what}, and reads this after that.`;
  }
  const held = calls.find(({ goesOnWithout }) => goesOnWithout === false);
  if (held !== undefined) {
    const time = long(held.since);
    return `It is at work, and reads this once its \`${held.name}\` is done${time === undefined ? "" : `, which has run for ${time}`}.`;
  }
  if (isHeardAtOnce) {
    return "It is at work, and reads this now.";
  }
  const [first] = calls;
  if (first === undefined) {
    return "It is at work, and reads this before its next step.";
  }
  const time = long(first.since);
  const most = calls.every(({ goesOnWithout }) => goesOnWithout === true)
    ? `, within ${Plural.count(WITH_NEWS / 60_000, "minute")}`
    : "";
  return `It is at work, and reads this before its next step${most}. It ${time === undefined ? "is" : "has been"} in \`${first.name}\`${time === undefined ? "" : ` for ${time}`}.`;
}

/** Who writes to a thread: the agent that it works for, the agent of another thread, or a program outside. */
export type Writes = "itsAgent" | "agent" | "outside";

/** What a request asks of the person, where they answer in words. */
const questionOf = ({ ask }: Pick<Request, "ask">): string | true =>
  (ask._tag === "Questions" ? ask.questions[0]?.question : undefined) ?? true;

/** When the agent of a thread reads what is written to it: in a line for who writes. */
export const makeWhenRead = Effect.fn("makeWhenRead")(function* () {
  const going = yield* GoingCalls;
  const history = yield* History;
  const projects = yield* Projects;
  const requests = yield* Requests;
  const inbox = yield* ThreadInbox;
  const marks = yield* MarkStore;

  const callsInTheWay = Effect.fnUntraced(function* (id: Thread.ThreadId, by: Writes, isToldOf: boolean) {
    const { turns } = yield* history.turns(yield* history.branch(id), { size: LAST_TURN });
    const from = turns.at(-1)?.first ?? 0;
    const open = openCallsIn(yield* history.itemsAfter(id, from - 1));
    if (open.length === 0) {
      return [];
    }
    const running = new Map<CallId, HeldCall>(going.awaited(id).map((one) => [one.callId, one]));
    // Those of a script begin with the ID of its call.
    const asked = (yield* requests.ofThread(id)).filter(
      (one) => one.threadId === id && one.answer === null && isWaitedFor(one),
    );
    return open.map(({ call: { callId, name }, since }): CallInTheWay => {
      const held = running.get(callId);
      const request = asked.find((one) => one.callId.split("/")[0] === callId);
      const goesOnWithout =
        by === "itsAgent" && (request !== undefined || (held !== undefined && mayLeave(held)))
          ? true
          : request !== undefined
            ? false
            : held === undefined
              ? "unknown"
              : held.isLeavable && held.waits === 0;
      return {
        name,
        since,
        goesOnWithout,
        asks: request === undefined ? undefined : isToldOf ? questionOf(request) : true,
      };
    });
  });

  return {
    /** As it is now, so before the message is there. `isToldOf` is whether who writes may know what the person is asked. */
    before: Effect.fnUntraced(function* (
      thread: ThreadMeta,
      { by, isToldOf }: { readonly by: Writes; readonly isToldOf: boolean },
    ) {
      const now = yield* Clock.currentTimeMillis;
      if (thread.queuedAt !== undefined) {
        return "It waits for its turn, and reads this as it begins.";
      }
      const limit = modelWaitOf(thread);
      if (limit !== undefined) {
        const from = limit.until === null ? "" : `, from ${Iso.minute(limit.until)} UTC on`;
        return `It waits for ${limit.model} to answer again, and reads this after that${from}.`;
      }
      const isWorking = thread.state === "running";
      const isStopped =
        by !== "itsAgent" &&
        thread.state === "idle" &&
        (yield* pending(inbox, thread.id)).some(({ isThrottled }) => !isThrottled);
      if (isStopped) {
        return "It was stopped, and reads this once the person has it go on.";
      }
      if (by === "outside" || (by === "agent" && !isWorking)) {
        const limits = wakeLimitsIn(yield* projects.settingsOf(thread));
        const before = yield* askStore(inbox.wokeAt(thread.id, now - HOUR, Math.max(limits.perMinute, limits.perHour)));
        const at = allowedFrom(before, limits);
        if (at > now) {
          return `It reads this from ${Iso.minute(at)} UTC on, as it is woken only so often.`;
        }
      }
      if (isWorking) {
        const calls = yield* callsInTheWay(thread.id, by, isToldOf);
        return whileAtWork(calls, { isHeardAtOnce: by === "itsAgent", now });
      }
      return "It is at rest, and begins with this now.";
    }),
    /** After it was sent: what somebody else has a hand in goes into no turn that is without them. */
    isApart: Effect.fnUntraced(function* (
      id: Thread.ThreadId,
      isIt: (message: Thread.MessageItem) => boolean,
      chosenAt?: number,
    ) {
      const { isRunning, mark } = yield* askStore(marks.going(id));
      const sent = isRunning ? (yield* pending(inbox, id)).findLast(({ message }) => isIt(message)) : undefined;
      return sent !== undefined && sent.isThrottled && !canJoin(mark, sent.ceiling, chosenAt);
    }),
  };
});

export const WITHOUT_WAKING = "Left without waking the thread, for the current or next turn it can join.";
/** In place of the line before, where that is so. */
export const APART = "It reads this in a turn of its own after the current one.";
