import type { TypedStep } from "@loft/domain/TypedStep";
import { passing, waitUntil } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import { expect, layer } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";

import { makeDriving } from "../src/terminals/driving.ts";
import { makeScreens } from "../src/terminals/terminalScreen.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import {
  agentHere,
  anotherTerminals,
  folderHere,
  inTerminals,
  localHere,
  localIn,
  TerminalsHere,
  TerminalsPlace,
} from "./support/kits/terminalsHere.ts";
import { makeLeapingClock } from "@loft/domain/testing/leapingClock";
import { linesIn } from "./support/plain.ts";

// Commands of agents that are typed into, in real terminals. The tools for that are in `agentsType.test.ts`.

/** The terminal of the only command that runs in a thread, once it has printed this. */
const terminalOf = Effect.fnUntraced(function* (
  thread: Effect.Success<ReturnType<typeof agentHere>>["thread"],
  prints = "",
) {
  const { commands, text } = yield* Terminals;
  const [one] = yield* commands(thread).pipe(waitUntil("the command to have a terminal", (all) => all.length > 0));
  const { id } = yield* Effect.fromNullishOr(one);
  yield* text(id).pipe(waitUntil(`the terminal to say “${prints}”`, (all) => all.includes(prints)));
  return id;
});
type Id = Effect.Success<ReturnType<typeof terminalOf>>;
/** As a tool does that types, by a clock of its own: a program may take longer than it is waited for. */
const typing = Effect.fnUntraced(function* (id: Id, steps: ReadonlyArray<TypedStep>) {
  const terminals = yield* Terminals;
  const screens = yield* makeScreens();
  const clock = yield* TestClock.make();
  let screen: Effect.Success<ReturnType<typeof screens>> | undefined;
  let isDone = false;
  let typed = 0;
  const { type } = makeDriving((size) =>
    Effect.tap(screens(size), (one) =>
      Effect.sync(() => {
        screen = one;
      }),
    ),
  );
  const driven = {
    ...(yield* terminals.size(id)),
    output: terminals.watch(id),
    write: (data: string) =>
      Effect.tap(terminals.type(id, data), () =>
        Effect.sync(() => {
          typed += 1;
        }),
      ),
    // Who types a password here is taken for the person.
    hidesInput: Effect.succeed(false),
  };
  const came = yield* type(driven, steps, Duration.seconds(20)).pipe(
    Effect.ensuring(
      Effect.sync(() => {
        isDone = true;
      }),
    ),
    Effect.provideService(Clock.Clock, clock),
    Effect.forkScoped,
  );
  const passes = <A>(time: Duration.Input, look: () => A) =>
    Effect.sync(look).pipe(passing(time), Effect.provideService(Clock.Clock, clock));
  const count = steps.reduce(
    (all, { text, key }) => all + (text === undefined ? 0 : 1) + (key === undefined ? 0 : 1),
    0,
  );
  yield* passes("50 millis", () => typed).pipe(waitUntil("all of it to be typed", (keys) => keys === count));
  return {
    came: Effect.gen(function* () {
      const all = yield* Fiber.join(came);
      return all._tag === "Written" ? all : yield* Effect.die(new Error("It was not typed"));
    }),
    /** Until the screen ends with this, from when on nothing more comes. */
    shows: (text: string) =>
      Effect.andThen(
        Effect.sync(() => screen?.picture().text ?? "").pipe(
          waitUntil(`a screen that ends with “${text}”`, (all) => all.endsWith(text)),
        ),
        passes("1 second", () => isDone).pipe(waitUntil("the screen to be still", (is) => is)),
      ),
  };
});
/** Answers with the screen once that ends with this. */
const typeInto = Effect.fnUntraced(function* (id: Id, shows: string, ...steps: ReadonlyArray<TypedStep>) {
  const driving = yield* typing(id, steps);
  yield* driving.shows(shows);
  return yield* driving.came;
}, Effect.scoped);
/** Answers once the command has ended by it. */
const endBy = Effect.fnUntraced(function* (id: Id, ...steps: ReadonlyArray<TypedStep>) {
  return yield* (yield* typing(id, steps)).came;
}, Effect.scoped);
const REPEATS = 'while read -r -p "say: " word; do echo "heard $word"; done; echo over';

layer(TerminalsHere, { excludeTestServices: true, timeout: "1 minute" })("a command that an agent types into", (it) => {
  it.effect("answers with its screen, in the size that it has", () =>
    Effect.gen(function* () {
      const { thread, run } = yield* agentHere();
      const running = yield* Effect.forkChild(run(yield* localHere, REPEATS, { interactive: true }));
      const id = yield* terminalOf(thread, "say: ");
      const first = yield* typeInto(id, "heard pears\nsay:", { text: "pears", key: "Enter" });
      expect(first).toMatchObject({ text: "say: pears\nheard pears\nsay:", cols: 120, rows: 32, isTyped: true });
      yield* (yield* Terminals).write(id, { _tag: "Resize", cols: 60, rows: 20 });
      const last = yield* endBy(id, { key: "Ctrl+D" });
      expect(last).toMatchObject({ cols: 60, rows: 20, ended: { exitCode: 0 } });
      expect(last.text).toContain("over");
      expect(yield* Fiber.join(running)).toMatchObject({ isError: false });
    }),
  );

  it.effect("is ended by Ctrl+C, also where it reads nothing", () =>
    Effect.gen(function* () {
      const { thread, run } = yield* agentHere();
      const running = yield* Effect.forkChild(run(yield* localHere, "echo begun; sleep 60"));
      const seen = yield* endBy(yield* terminalOf(thread, "begun"), { key: "Ctrl+C" });
      expect(seen.ended).toBeDefined();
      expect((yield* Fiber.join(running)).isError).toBe(true);
    }),
  );

  it.effect("tells of a password that is asked for, and of nothing else", () =>
    Effect.gen(function* () {
      const { thread, run } = yield* agentHere();
      const here = yield* localHere;
      const asks = 'read -r -p "Name: " name; read -rs -p "Password: " word </dev/tty; echo; read -r -p "Sure? " sure';
      yield* Effect.forkChild(run(here, asks, { interactive: true }));
      const id = yield* terminalOf(thread, "Name: ");
      const { hidesInput } = yield* Terminals;
      const before = (yield* typeInto(id, "Mi", { text: "Mi" })).text;
      const atName = yield* hidesInput(id);
      const asked = (yield* typeInto(id, "Password:", { text: "ra", key: "Enter" })).text;
      const atPassword = yield* hidesInput(id);
      const after = (yield* typeInto(id, "Sure?", { text: "s3cret", key: "Enter" })).text;
      const atLast = yield* hidesInput(id);
      expect([atName, atPassword, atLast]).toEqual([false, true, false]);
      expect([before, asked, after]).toEqual(["Name: Mi", "Name: Mira\nPassword:", "Name: Mira\nPassword:\nSure?"]);
    }),
  );

  it.effect("waits for the person while it is silent, until an agent has typed into it", () =>
    Effect.gen(function* () {
      const here = yield* localHere;
      const silentAfter = Effect.fnUntraced(function* (...steps: ReadonlyArray<TypedStep>) {
        const { thread, run } = yield* agentHere();
        const { clock, pass } = makeLeapingClock();
        const told: Array<Tool.Silence> = [];
        yield* run(here, REPEATS, { interactive: true }).pipe(
          Effect.provideService(Tool.CallSilences, (silence) => (quiet) => {
            told.push(silence);
            return quiet;
          }),
          Effect.provideService(Clock.Clock, clock),
          Effect.forkChild,
        );
        const id = yield* terminalOf(thread, "say: ");
        yield* steps.length === 0 ? Effect.void : typeInto(id, "pears", ...steps);
        yield* Effect.andThen(
          pass("11 minutes"),
          Effect.sync(() => told.length),
        ).pipe(waitUntil("the command to be silent for long", (count) => count > 0));
        return told[0]?.isInteractive;
      });
      expect(yield* silentAfter()).toBe(true);
      expect(yield* silentAfter({ text: "pears" })).toBe(false);
    }),
  );
});

layer(TerminalsPlace, { excludeTestServices: true, timeout: "1 minute" })("typing over a restart", (it) => {
  it.effect("goes on in the same command, whose screen has what came before", () =>
    Effect.gen(function* () {
      const cwd = yield* folderHere;
      const how = { interactive: true, callId: "asks", isLeft: true };
      const { here, thread } = yield* Effect.gen(function* () {
        const local = yield* localIn(cwd);
        const agent = yield* agentHere();
        yield* Effect.forkScoped(agent.run(local, REPEATS, how));
        const id = yield* terminalOf(agent.thread, "say: ");
        yield* typeInto(id, "heard pears\nsay:", { text: "pears", key: "Enter" });
        return { here: local, thread: agent.thread };
      }).pipe(inTerminals);
      const seen = yield* Effect.gen(function* () {
        const agent = yield* agentHere(thread);
        yield* Effect.forkScoped(agent.run(here, REPEATS, how));
        return yield* typeInto(yield* terminalOf(thread), "heard plums\nsay:", { text: "plums", key: "Enter" });
      }).pipe(inTerminals);
      expect(seen.text).toBe("say: pears\nheard pears\nsay: plums\nheard plums\nsay:");
    }),
  );

  it.effect("goes to the server that follows the command, or has it come over", () =>
    Effect.gen(function* () {
      const [one, other] = [yield* anotherTerminals, yield* anotherTerminals];
      const fs = yield* FileSystem.FileSystem;
      const { here, id } = yield* Effect.gen(function* () {
        const local = yield* localHere;
        const { thread, run } = yield* agentHere();
        const command = `cd ${local.cwd}; while read -r word; do echo "$word" | tee -a log; done`;
        yield* Effect.forkScoped(run(local, command, { interactive: true }));
        return { here: local, id: yield* terminalOf(thread) };
      }).pipe(Effect.provideContext(one));
      yield* typeInto(id, "pears\npears", { text: "pears", key: "Enter" }).pipe(Effect.provideContext(one));
      // As a person does whose page is on the other one.
      yield* Effect.flatMap(Terminals, ({ write }) => write(id, { _tag: "Input", data: "plums\r" })).pipe(
        Effect.provideContext(other),
      );
      yield* linesIn(`${here.cwd}/log`, 2);
      const seen = yield* typeInto(id, "figs\nfigs", { text: "figs", key: "Enter" }).pipe(Effect.provideContext(one));
      expect(yield* fs.readFileString(`${here.cwd}/log`)).toBe("pears\nplums\nfigs\n");
      expect(seen.text).toBe("pears\npears\nplums\nplums\nfigs\nfigs");
    }),
  );
});
