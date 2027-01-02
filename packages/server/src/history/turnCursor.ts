import type { EngineSessionId, UsageByModel } from "@loft/domain/Engine";
import type { ProjectId } from "@loft/domain/Project";
import type * as Thread from "@loft/domain/Thread";
import { addUsed } from "@loft/domain/Usage";
import type { Used } from "@loft/engine/Engine";
import * as Effect from "effect/Effect";

import { PluginRegistry } from "../registry/PluginRegistry.ts";
import { joined, restored, saidTo, withComing, withoutPlaces } from "./Mark.ts";
import type { Mark, Said } from "./Mark.ts";
import { TurnCapture, TurnStore } from "./TurnStore.ts";
import type { TurnNow } from "./TurnStore.ts";

/** The last turn that a branch shows, with whose word from outside stands behind it, and behind the next one. */
interface Cursor extends Omit<TurnNow, "state"> {
  /** `Inherited`: it is of a branch that this one left, or there is none yet. `Ended`: it may go on for an answer. */
  readonly _tag: "Inherited" | "Ended" | "Running";
  readonly state: Thread.TurnState;
  readonly ordinal: number;
  /** Whether it began as a call was silent: nothing that anybody waits for goes on in it. */
  readonly isOfSilence: boolean;
  /** What of it is not written down yet: all of one that has just begun, or what was changed. */
  readonly left:
    | { readonly _tag: "Nothing" }
    | { readonly _tag: "All"; readonly first: number }
    | { readonly _tag: "Changes"; readonly hasEnded: boolean };
}
const NOTHING = { _tag: "Nothing" } as const;
const NONE_USED: UsageByModel = {};
const BEFORE_ANY: Cursor = {
  _tag: "Inherited",
  state: "done",
  ordinal: 0,
  isOfSilence: false,
  ceiling: null,
  leaves: null,
  usage: NONE_USED,
  context: undefined,
  left: NOTHING,
};

interface Place {
  readonly threadId: Thread.ThreadId;
  readonly projectId: ProjectId;
  readonly branchId: Thread.BranchId;
  readonly sessionId: EngineSessionId;
}

/**
 * Follows the turns of a branch as a session tells of them: which one goes on, and who has a hand in it. The thread is
 * locked, so nobody else changes them meanwhile, and each is written once, with `save` at the end.
 */
export const makeTurnCursors = Effect.fn("makeTurnCursors")(function* () {
  const [turns, { spendings }] = yield* Effect.all([TurnStore, PluginRegistry]);

  return Effect.fnUntraced(function* ({ threadId, projectId, branchId, sessionId }: Place) {
    const capture = yield* TurnCapture;
    const last = yield* turns.last(branchId);
    let cursor: Cursor =
      last === undefined
        ? BEFORE_ANY
        : {
            ...last,
            context: undefined,
            left: NOTHING,
            _tag: last.branchId !== branchId ? "Inherited" : last.state === "running" ? "Running" : "Ended",
          };
    const change = (
      changes: Partial<Pick<Cursor, "_tag" | "state" | "ceiling" | "leaves" | "usage" | "context" | "patch">>,
    ) => {
      const { left } = cursor;
      const isEnding = cursor._tag === "Running" && changes._tag === "Ended";
      cursor = {
        ...cursor,
        ...changes,
        left:
          left._tag === "All"
            ? left
            : {
                _tag: "Changes",
                hasEnded: changes._tag === "Running" ? false : isEnding || (left._tag === "Changes" && left.hasEnded),
              },
      };
    };
    const save = Effect.suspend(() => {
      const { ordinal, state, ceiling, leaves, usage, context, left } = cursor;
      const now = {
        branchId,
        ordinal,
        state,
        ceiling,
        leaves,
        usage,
        context,
        ...(cursor.patch === undefined ? {} : { patch: cursor.patch }),
      };
      cursor = { ...cursor, left: NOTHING };
      switch (left._tag) {
        case "Nothing":
          return Effect.void;
        case "All":
          return turns.add({
            ...now,
            first: left.first,
            sessionId,
            ...(capture.start === undefined ? {} : { trees: capture.start }),
          });
        case "Changes":
          return turns.change(now, left.hasEnded);
      }
    });

    return {
      /**
       * Something is said or done now, at a position: it belongs to the turn that goes on, or begins one, which this
       * answers. `by` is what the agent hears, if it is that.
       */
      work: Effect.fnUntraced(function* (position: number, by: "answer" | "silence" | "other") {
        if (cursor._tag === "Running") {
          return false;
        }
        if (by === "answer" && cursor._tag === "Ended" && !cursor.isOfSilence) {
          // What a subagent answers, or a call that was left, goes on with what it was asked for.
          change({ _tag: "Running", state: "running" });
          return true;
        }
        yield* save;
        // Whoever wrote before has a hand in it, also in a fork or another version, and after what was summed up.
        const { ordinal, leaves } = cursor;
        cursor = {
          _tag: "Running",
          state: "running",
          ordinal: ordinal + 1,
          isOfSilence: by === "silence",
          ceiling: leaves,
          leaves,
          usage: NONE_USED,
          context: undefined,
          left: { _tag: "All", first: position },
        };
        return true;
      }),

      /**
       * The turn that goes on has a message. One of the person frees what comes: this turn, only if it begins with it. A
       * turn that begins with a message is from no other place than that, whatever was before: an agent may answer there.
       */
      hear: (said: ReadonlyArray<Said>, isPerson: boolean, hasBegun: boolean) => {
        const { ceiling, leaves } = cursor;
        const mark = joined(said.map((one) => saidTo(ceiling, one)));
        // With a new word it is another turn, for which nobody's limit was taken off yet.
        const kept = (all: Mark | null) => (said.some((one) => one.isNewWord) ? restored(all) : all);
        const [before, left] = hasBegun
          ? [withoutPlaces(kept(ceiling)), withoutPlaces(kept(leaves))]
          : [ceiling, leaves];
        if (cursor._tag !== "Running" || (mark === null && !isPerson && before === ceiling)) {
          return;
        }
        change({
          ceiling: hasBegun ? joined([isPerson ? null : before, mark]) : withComing(before, mark),
          leaves: isPerson ? mark : hasBegun ? joined([left, mark]) : withComing(left, mark),
        });
      },

      /** What is summed up between two turns belongs to the one before. */
      use: Effect.fnUntraced(function* (used: Used | undefined) {
        if (used === undefined) {
          return;
        }
        yield* spendings.used({ threadId, projectId, models: used.models });
        if (cursor._tag !== "Inherited") {
          change({ usage: addUsed(cursor.usage, used.models), context: used.context ?? cursor.context });
        }
      }),

      isRunning: () => cursor._tag === "Running",
      end: (state: Exclude<Thread.TurnState, "running">, at: number) => {
        const { end } = capture;
        change({
          _tag: "Ended",
          state,
          ...(end?.branchId === branchId && end.ordinal === cursor.ordinal ? { patch: { value: end.patch, at } } : {}),
        });
      },
      save,
    };
  });
});
