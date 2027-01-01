import type * as Terminal from "@loft/domain/Terminal";
import { sentBy } from "@loft/domain/TypedStep";
import type { TypedStep } from "@loft/domain/TypedStep";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

import type { Picture, Screens, Size } from "./terminalScreen.ts";
import type { TerminalEvent } from "./Terminals.ts";

/** A terminal that somebody looks at and types into, wherever it is. */
export interface Driven<E> extends Size {
  /** All that it printed, and then what it prints. */
  readonly output: Stream.Stream<TerminalEvent, E>;
  /** Answers whether it was handed on. */
  readonly write: (data: string) => Effect.Effect<boolean, E>;
  /** Whether it does not show what is typed now, as where a password is asked for. Once it has begun, if it has not yet. */
  readonly hidesInput: Effect.Effect<boolean, E>;
}

export interface Seen extends Picture, Size {
  /** Whether it had printed nothing for a moment. */
  readonly isStill: boolean;
  /** Set once the program in it has ended. */
  readonly ended?: Terminal.TerminalEnded;
}

/** What came of typing. */
export type Typed =
  /** All of it was written. `isTyped` is whether it was handed on. */
  | (Seen & { readonly _tag: "Written"; readonly isTyped: boolean })
  /** The terminal did not show what is typed any more, so only this was written. */
  | { readonly _tag: "Stopped"; readonly typed: ReadonlyArray<TypedStep> };

/** With nothing printed for so long, it is taken to wait. An editor may take half of that to write a file. */
const STILL = Duration.toMillis("1 second");
/** For so long one that is only looked at may go on printing, or say its first word. */
const LOOKED_AT = Duration.toMillis("3 seconds");
/** Programs read what comes at once as one key. */
const BETWEEN_KEYS = Duration.millis(50);

/**
 * A text as a keyboard types it, line by line, as each may have the next one be a password. A program that asks to know
 * what is pasted takes several lines as one text.
 */
const piecesOf = (text: string, isPasteMarked: boolean): ReadonlyArray<string> => {
  const typed = text.replace(/\r?\n/g, "\r");
  return isPasteMarked && typed.includes("\r")
    ? [`\u001B[200~${typed}\u001B[201~`]
    : typed.split(/(?<=\r)/).filter((piece) => piece !== "");
};
/** The same for who reads what was typed. */
const stepOf = (piece: string): TypedStep =>
  piece.endsWith("\r") ? { text: piece.slice(0, -1), key: "Enter" } : { text: piece };

/** Opens the screen of a terminal as it is now, and goes on with it until the scope closes. */
const open = Effect.fnUntraced(function* <E>(screens: Screens, { output, write, hidesInput, cols, rows }: Driven<E>) {
  const screen = yield* screens({ cols, rows });
  const isCaughtUp = yield* Deferred.make<void, E>();
  const over = yield* Deferred.make<Terminal.TerminalEnded, E>();
  let printedAt: number | undefined;
  /** How often it has printed. */
  let prints = 0;
  yield* output.pipe(
    Stream.runForEach((event) =>
      Effect.gen(function* () {
        if (event._tag === "Output") {
          screen.take(event.bytes);
          prints += 1;
          printedAt = yield* Clock.currentTimeMillis;
        } else {
          yield* event._tag === "CaughtUp" ? Deferred.succeed(isCaughtUp, undefined) : Deferred.succeed(over, event);
        }
      }),
    ),
    Effect.tapCause((cause) => Effect.andThen(Deferred.failCause(isCaughtUp, cause), Deferred.failCause(over, cause))),
    // BOUNDARY: Both waiters already receive the full cause above; this reader has no other caller.
    Effect.ignoreCause,
    Effect.forkScoped,
  );
  yield* Deferred.await(isCaughtUp);

  /** Answers whether it came to rest in time. `since` is when it was given something to do, if it was. */
  const resting = Effect.fnUntraced(function* (within: number, since?: number) {
    const until = (yield* Clock.currentTimeMillis) + within;
    for (;;) {
      const now = yield* Clock.currentTimeMillis;
      const last = Math.max(printedAt ?? 0, since ?? 0);
      const left = (last === 0 ? until : last + STILL) - now;
      if (last > 0 && left <= 0) {
        return true;
      }
      if (now >= until) {
        return false;
      }
      yield* Effect.sleep(Math.min(left, until - now));
    }
  });
  const seen = Effect.fnUntraced(function* (within: number, since?: number) {
    const how = yield* Effect.raceFirst(resting(within, since), Deferred.await(over));
    const picture = { ...screen.picture(), cols, rows };
    return (
      typeof how === "boolean" ? { ...picture, isStill: how } : { ...picture, isStill: true, ended: how }
    ) satisfies Seen;
  });
  return {
    seen,
    /** Answers whether all was handed on, or with what was typed until a password was asked for. */
    type: Effect.fnUntraced(function* (steps: ReadonlyArray<TypedStep>) {
      const typed: Array<TypedStep> = [];
      let isTyped = true;
      /** How often it had printed as it was looked at last, if only text was typed since. */
      let lookedAt: number | undefined;
      const isHiding = Effect.suspend(() => {
        if (lookedAt === prints) {
          return Effect.succeed(false);
        }
        lookedAt = prints;
        return hidesInput;
      });
      const send = Effect.fnUntraced(function* (data: string, step: TypedStep) {
        isTyped = (yield* write(data)) && isTyped;
        typed.push(step);
        // A key may send a line, as Ctrl+J does too.
        lookedAt = step.key === undefined ? lookedAt : undefined;
        yield* Effect.sleep(BETWEEN_KEYS);
      });
      if (printedAt === undefined) {
        // One that has only just begun may not read yet, and what it is given before that is lost to some. To look waits
        // until it has begun.
        if (yield* isHiding) {
          return typed;
        }
        yield* Effect.raceFirst(resting(LOOKED_AT), Deferred.await(over));
        lookedAt = undefined;
      }
      for (const { text = "", key } of steps) {
        const pieces = piecesOf(text, screen.wants().isPasteMarked);
        for (const piece of pieces) {
          if (yield* isHiding) {
            return typed;
          }
          yield* send(piece, stepOf(piece));
        }
        if (key !== undefined) {
          // Behind a text of its own it only says what becomes of that, unless the text was a line already.
          if ((pieces.length === 0 || lookedAt === undefined) && (yield* isHiding)) {
            return typed;
          }
          // Asked only now: the text may have changed what the program wants.
          yield* send(sentBy(key, screen.wants()) ?? "", { key });
        }
      }
      return isTyped;
    }),
  };
});

/** Looks at terminals as a person does, and types into them. Nothing is kept of one that nobody looks at. */
export const makeDriving = (screens: Screens) => ({
  /** The screen as it is now. One that prints just then is given a moment. */
  see: <E>(terminal: Driven<E>): Effect.Effect<Seen, E> =>
    Effect.scoped(Effect.flatMap(open(screens, terminal), ({ seen }) => seen(LOOKED_AT))),
  /**
   * Types all of it in order, and answers with the screen once that is still, or as it is after `within`. It stops where
   * what is typed is not shown any more, right before that is written.
   */
  type: <E>(terminal: Driven<E>, steps: ReadonlyArray<TypedStep>, within: Duration.Duration): Effect.Effect<Typed, E> =>
    Effect.scoped(
      Effect.gen(function* () {
        const { type, seen } = yield* open(screens, terminal);
        const how = yield* type(steps);
        if (typeof how !== "boolean") {
          return { _tag: "Stopped", typed: how };
        }
        const now = yield* Clock.currentTimeMillis;
        return { ...(yield* seen(Duration.toMillis(within), now)), _tag: "Written", isTyped: how };
      }),
    ),
});
