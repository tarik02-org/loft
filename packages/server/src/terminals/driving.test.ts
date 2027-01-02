import * as NodeServices from "@effect/platform-node/NodeServices";
import { expect, layer } from "@effect/vitest";
import { passing, stays, waitUntil } from "@loft/domain/testing/waiting";
import type { TypedStep } from "@loft/domain/TypedStep";
import type * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";

import { makeDriving } from "./driving.ts";
import { makeScreens } from "./terminalScreen.ts";
import type { TerminalEvent } from "./Terminals.ts";

const output = (text: string): TerminalEvent => ({ _tag: "Output", bytes: new TextEncoder().encode(text) });

/** A terminal that has printed this, and then does what a test says. */
const terminal = Effect.fnUntraced(function* (before: string) {
  const events = yield* Queue.unbounded<TerminalEvent, Cause.Done>();
  yield* Queue.offerAll(events, [...(before === "" ? [] : [output(before)]), { _tag: "CaughtUp" }]);
  const typed: Array<string> = [];
  let isHiding = false;
  let looks = 0;
  const { see, type } = makeDriving(yield* makeScreens());
  const driven = {
    cols: 40,
    rows: 5,
    output: Stream.fromQueue(events),
    write: (data: string) =>
      Effect.sync(() => {
        typed.push(data);
        return true;
      }),
    hidesInput: Effect.sync(() => {
      looks += 1;
      return isHiding;
    }),
  };
  return {
    typed,
    prints: (text: string) => Queue.offer(events, output(text)),
    /** Takes a line without showing it from then on, as for a password. */
    hides: Effect.sync(() => {
      isHiding = true;
    }),
    isLookedAt: Effect.sync(() => looks).pipe(waitUntil("somebody to look how it is set", (count) => count > 0)),
    ends: (exitCode: number) => Queue.offer(events, { _tag: "Ended", state: "exited", exitCode }),
    see: Effect.forkChild(see(driven), { startImmediately: true }),
    type: (steps: ReadonlyArray<TypedStep>, within: Duration.Input = "10 seconds") =>
      Effect.forkChild(type(driven, steps, Duration.fromInputUnsafe(within)), { startImmediately: true }),
    hasTyped: (count: number) =>
      Effect.sync(() => typed.length).pipe(
        passing("10 millis"),
        waitUntil(`${count} things to be typed`, (all) => all >= count),
      ),
  };
});
/** What has come of it by then, if anything. */
const after = <A>(fiber: Fiber.Fiber<A>, time: Duration.Input) =>
  Effect.sync(() => fiber.pollUnsafe()).pipe(passing(time));
const seenAt = <A>(fiber: Fiber.Fiber<A>, time: Duration.Input) =>
  Effect.sync(() => fiber.pollUnsafe()).pipe(
    passing(time),
    waitUntil("the screen", (exit) => exit !== undefined),
    Effect.andThen(Fiber.join(fiber)),
  );

layer(NodeServices.layer)("a terminal that is driven", (it) => {
  it.effect("is typed into key by key, and answers with the screen once that is still", () =>
    Effect.gen(function* () {
      const { type, typed, hasTyped, prints } = yield* terminal(">>> ");
      const typing = yield* type([{ text: "6*7", key: "Enter" }, { key: "Ctrl+D" }]);
      yield* hasTyped(3);
      yield* prints("6*7\r\n42\r\n>>> ");
      expect(yield* seenAt(typing, "100 millis")).toMatchObject({
        text: ">>> 6*7\n42\n>>>",
        isStill: true,
        isTyped: true,
        cursor: { row: 3, column: 5 },
      });
      expect(typed).toEqual(["6*7", "\r", "\u0004"]);
    }),
  );

  it.effect("answers as it is where it never comes to rest", () =>
    Effect.gen(function* () {
      const { type, hasTyped, prints } = yield* terminal("$ ");
      const typing = yield* type([{ text: "yes", key: "Enter" }], "2 seconds");
      yield* hasTyped(2);
      let count = 0;
      while ((yield* after(typing, "100 millis")) === undefined) {
        count += 1;
        yield* prints(`y${count}\r\n`);
      }
      // Its limit is two seconds.
      expect(count).toBeLessThan(40);
      expect(yield* Fiber.join(typing)).toMatchObject({ isStill: false });
    }),
  );

  it.effect("sends arrows as its program has asked for them, and several lines as something pasted", () =>
    Effect.gen(function* () {
      const plain = yield* terminal("$ ");
      yield* seenAt(yield* plain.type([{ text: "a\nb" }, { key: "ArrowDown" }]), "100 millis");
      const asking = yield* terminal("\u001B[?1h\u001B[?2004h$ ");
      yield* seenAt(yield* asking.type([{ text: "a\nb" }, { text: "c", key: "ArrowDown" }]), "100 millis");
      expect(plain.typed).toEqual(["a\r", "b", "\u001B[B"]);
      expect(asking.typed).toEqual(["\u001B[200~a\rb\u001B[201~", "c", "\u001BOB"]);
    }),
  );

  it.effect("is given a moment for its first word before anything is typed", () =>
    Effect.gen(function* () {
      const { type, typed, prints } = yield* terminal("");
      const typing = yield* type([{ key: "Enter" }]);
      // No time goes by here, and to open the screen takes some.
      const early = yield* Effect.sync(() => typed.length).pipe(stays((count) => count === 0));
      yield* prints("Go on? ");
      yield* seenAt(typing, "100 millis");
      expect([early, typed]).toEqual([0, ["\r"]]);
    }),
  );

  it.effect("is typed nothing into once it does not show that, however late it begins to", () =>
    Effect.gen(function* () {
      const waiting = yield* terminal("");
      const guessing = yield* waiting.type([{ text: "guessed", key: "Enter" }]);
      // It waits for the first word then.
      yield* waiting.isLookedAt;
      yield* waiting.hides;
      yield* waiting.prints("Password: ");
      expect(yield* seenAt(guessing, "100 millis")).toEqual({ _tag: "Stopped", typed: [] });
      expect(waiting.typed).toEqual([]);
      for (const steps of [
        [{ text: "sudo ls\nguessed", key: "Enter" }],
        [{ text: "sudo ls", key: "Enter" }, { text: "guessed" }],
      ]) {
        const between = yield* terminal("$ ");
        const typing = yield* between.type(steps);
        yield* between.hasTyped(steps.length);
        // Also where it has not said a word of it.
        yield* between.hides;
        expect(yield* seenAt(typing, "100 millis")).toMatchObject({ _tag: "Stopped" });
        expect(between.typed.join("")).toBe("sudo ls\r");
      }
    }),
  );

  it.effect("says that its program has ended, with what stood there last", () =>
    Effect.gen(function* () {
      const { type, hasTyped, prints, ends } = yield* terminal(">>> ");
      const typing = yield* type([{ key: "Ctrl+D" }]);
      yield* hasTyped(1);
      yield* prints("bye");
      yield* ends(3);
      expect(yield* seenAt(typing, "1 millis")).toMatchObject({ text: ">>> bye", ended: { exitCode: 3 } });
    }),
  );

  it.effect("is seen without a key being typed", () =>
    Effect.gen(function* () {
      const { see, typed } = yield* terminal("listening on 5173");
      expect(yield* seenAt(yield* see, "100 millis")).toMatchObject({ text: "listening on 5173", isStill: true });
      expect(typed).toEqual([]);
    }),
  );
});
