import type { CallId } from "@loft/domain/CallId";
import type { ThreadId } from "@loft/domain/Thread";
import * as Layer from "effect/Layer";

import { isAside } from "./askPerson.ts";
import { GoingCalls } from "./GoingCalls.ts";
import { awaitsOutcome, isLeft } from "./heldCall.ts";
import type { HeldCall } from "./heldCall.ts";

/** Calls by their threads and IDs. A thread without any is not in it. */
const makeCalls = () => {
  const calls = new Map<ThreadId, Map<CallId, HeldCall>>();
  return {
    of: (id: ThreadId): ReadonlyArray<HeldCall> => [...(calls.get(id)?.values() ?? [])],
    find: (id: ThreadId, callId: CallId) => calls.get(id)?.get(callId),
    has: (id: ThreadId) => calls.has(id),
    add: (id: ThreadId, call: HeldCall): void => {
      const all = calls.get(id) ?? new Map<CallId, HeldCall>();
      calls.set(id, all.set(call.callId, call));
    },
    remove: (id: ThreadId, callId: CallId): void => {
      const all = calls.get(id);
      all?.delete(callId);
      if (all?.size === 0) {
        calls.delete(id);
      }
    },
  };
};

const makeGoingCalls = () => {
  const [going, running] = [makeCalls(), makeCalls()];

  const of = going.of;
  const find = going.find;
  const hasSome = going.has;
  // It has done already what it does without an answer.
  const isAwaited = (id: ThreadId) => going.of(id).some((call) => !isAside(call) && awaitsOutcome(call));

  const add = going.add;

  const remove = going.remove;

  const awaited = (id: ThreadId) => running.of(id).filter((call) => !isLeft(call));

  const runs = running.add;

  const over = running.remove;

  return GoingCalls.of({ of, find, hasSome, isAwaited, add, remove, awaited, runs, over });
};

export const GoingCallsLive = Layer.sync(GoingCalls, makeGoingCalls);
