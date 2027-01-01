import { ask } from "@loft/database/Store";
import type { Live } from "@loft/domain/Thread";
import { Person } from "@loft/plugin/server/Person";
import { linkButton } from "effect/chat/ChatUi";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";

import type { ChatConnection } from "../contract/Connections.ts";
import type { AtWork, WorkSign } from "../contract/WorkSign.ts";
import { ChatStore } from "./ChatStore.ts";
import { stepOf } from "./steps.ts";
import { noteLine } from "./ownLines.ts";
import { threadAt } from "./store/ties.ts";
import type { Tie, TieId } from "./store/ties.ts";

const ENDS = {
  failed: "It failed.",
  stopped: "Stopped.",
  /** The service refused it, and would again. */
  refused: "The answer is in Loft: it could not be shown here.",
} as const;

interface Shown {
  readonly tie: Tie;
  /** Another object whenever something is new. */
  now: AtWork;
  /** Whether somebody there waits for the agent. */
  isWaitedFor: boolean;
  /**
   * An answer has begun or is there, which says enough. If the agent goes on after it, that is shown again: `step` is
   * whether the message with the answer is whole, so that anything more is another step.
   */
  answered: "no" | "now" | "step";
  showing: Fiber.Fiber<never> | undefined;
}

const signOf = (connection: ChatConnection | undefined, tie: Tie): WorkSign | undefined =>
  connection?.atWork?.(threadAt(tie.place));

/** Has each place show in its service's own way that the agent is at it, for as long as it is. */
export const makeStatuses = Effect.fn("makeStatuses")(function* (
  connectionOf: (tie: Tie) => Effect.Effect<ChatConnection | undefined>,
) {
  const store = yield* ChatStore;
  const person = yield* Person;
  const scope = yield* Effect.scope;
  const all = new Map<TieId, Shown>();
  let step: string | undefined;

  const known = (tie: Tie): Shown => {
    const one = all.get(tie.id) ?? {
      tie,
      now: { step, answer: undefined },
      isWaitedFor: false,
      answered: "no",
      showing: undefined,
    };
    all.set(tie.id, one);
    return one;
  };
  const begin = Effect.fnUntraced(function* (one: Shown) {
    const connection = yield* connectionOf(one.tie);
    const sign = signOf(connection, one.tie);
    if (one.showing !== undefined || connection === undefined || sign === undefined) {
      return;
    }
    const owner = yield* ask(store.owners.of(connection.id));
    const alone = yield* Effect.orElseSucceed(connection.aloneWith(threadAt(one.tie.place)), () => null);
    const canStop = owner !== undefined && owner.userId === alone;
    one.showing = yield* Effect.forkIn(
      sign.show(
        Effect.sync(() => one.now),
        { canStop },
      ),
      scope,
    );
  });
  const end = Effect.fnUntraced(function* (one: Shown) {
    const { showing } = one;
    one.showing = undefined;
    one.now = { ...one.now, answer: undefined };
    yield* showing === undefined ? Effect.void : Fiber.interrupt(showing);
  });

  return {
    /** A message from there has come to the agent, or waits for it. */
    show: (tie: Tie) => {
      const one = known(tie);
      one.isWaitedFor = true;
      one.answered = "no";
      return begin(one);
    },
    /** Whether it is shown there, or an answer says as much. */
    isShown: ({ id }: Tie) => {
      const one = all.get(id);
      return one?.isWaitedFor === true && (one.showing !== undefined || one.answered !== "no");
    },
    /** Those that are left go to other threads by now, which show it themselves. */
    keepOnly: Effect.fnUntraced(function* (ties: ReadonlyArray<Tie>) {
      for (const one of all.values()) {
        if (!ties.some(({ id }) => id === one.tie.id)) {
          all.delete(one.tie.id);
          yield* end(one);
        }
      }
    }),
    /** What the agent does now. */
    goesOn: Effect.fnUntraced(function* (live: Live) {
      step = stepOf(live);
      const isAtTools = live.tools.some(({ isLeft }) => isLeft !== true);
      for (const one of all.values()) {
        one.now = one.now.step === step ? one.now : { ...one.now, step };
        if (one.isWaitedFor && one.answered === "step" && (isAtTools || live.partial !== null)) {
          one.answered = "no";
          yield* begin(one);
        }
      }
    }),
    /** A message of the agent is whole. */
    isWhole: () => {
      for (const one of all.values()) {
        one.answered = one.answered === "now" ? "step" : one.answered;
      }
    },
    /** Whether an answer grows in what is shown there. */
    hasAnswer: (tie: Tie) => Effect.map(connectionOf(tie), (connection) => signOf(connection, tie)?.hasAnswer === true),
    /** What there is of such an answer by now. */
    writes: (tie: Tie, answer: string) => {
      const one = known(tie);
      one.now = { ...one.now, answer };
      return begin(one);
    },
    /** It was not so: the agent begins it anew. */
    drops: Effect.fnUntraced(function* (tie: Tie) {
      const one = known(tie);
      one.now = { ...one.now, answer: undefined };
      yield* one.isWaitedFor ? Effect.void : end(one);
    }),
    /** To be done before an answer is sent there: what is shown would stand below it. */
    answers: (tie: Tie) => {
      const one = known(tie);
      one.answered = "now";
      return end(one);
    },
    /** Nobody there waits any more. With `said` they are told nothing, and else how it ended. */
    end: Effect.fnUntraced(function* (tie: Tie, how: "said" | keyof typeof ENDS) {
      const one = all.get(tie.id);
      const connection = yield* connectionOf(tie);
      if (one === undefined || !one.isWaitedFor) {
        return;
      }
      one.isWaitedFor = false;
      yield* end(one);
      if (how === "said" || connection === undefined) {
        return;
      }
      const link = linkButton({ label: "Open in Loft", url: person.linkTo(tie.threadId) });
      yield* connection.adapter
        .post(threadAt(tie.place), { markdown: ENDS[how], ...(how === "refused" ? { actions: [link] } : {}) })
        .pipe(
          Effect.tap(({ id }) => noteLine(store, connection, tie.place, { messageId: id, words: ENDS[how] })),
          Effect.catchTag("ChatError", (error) =>
            Effect.logWarning("A chat did not take a message", { table: "ties", row: tie.id, error }),
          ),
        );
    }),
  };
});
export type Statuses = Effect.Success<ReturnType<typeof makeStatuses>>;
