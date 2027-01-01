import { CallId } from "@loft/domain/CallId";
import { waitFor } from "@loft/domain/testing/waiting";
import * as Tool from "@loft/engine/Tool";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Redacted from "effect/Redacted";
import { expect, it } from "@effect/vitest";

import { commandSlots, makeBashTool } from "./bashTool.ts";
import type { Command, Place } from "./Places.ts";
import { NOTHING_GIVEN } from "../credentials/given.ts";
import type { Given } from "../credentials/given.ts";

const callOf = (callId: string): Tool.ToolCall => ({
  callId: CallId.make(callId),
  inScript: true,
  output: () => undefined,
  resumes: () => true,
});
const TOKEN: Given = { ...NOTHING_GIVEN, env: { TOKEN: Redacted.make("secret") } };

const unused = Effect.die(new Error("A command needs nothing else of a place"));
const placeOf = (run: Place["run"], begun: Place["begun"] = () => Effect.succeed(false)): Place => ({
  name: "nimbus",
  isWholeComputer: false,
  canBeUsed: unused,
  look: () => unused,
  open: unused,
  openFile: () => unused,
  writeFile: () => unused,
  filesAt: () => unused,
  makeExecutable: () => unused,
  copies: "always",
  gives: ["environment"],
  begun,
  run,
});

it.live("asks for credentials once, and not again for a call that goes on after a restart", () =>
  Effect.gen(function* () {
    const commands: Array<Command> = [];
    const asked: Array<string> = [];
    const place = placeOf(
      (command) =>
        Effect.sync(() => {
          commands.push(command);
          return { output: "done\n", exitCode: 0 };
        }),
      (callId) => Effect.succeed(callId === "old"),
    );
    const bash = makeBashTool({
      slots: yield* commandSlots,
      keep: (path) => Effect.succeed(`in ${path}`),
      placeOf: () => Effect.succeed(place),
      commitsFor: () => Effect.undefined,
      insteadOfLogin: Effect.succeed(new Map()),
      give: (_callId, _names, { detail }) =>
        Effect.sync(() => {
          asked.push(detail);
          return TOKEN;
        }),
    });
    const input = { command: "deploy", credentials: { TOKEN: "loft/token" } };
    yield* bash.run(input, callOf("new"));
    yield* bash.run(input, callOf("old"));
    yield* bash.run({ command: "ls" }, callOf("plain"));

    expect(asked).toEqual(["At nimbus: deploy"]);
    expect(commands.map(({ given }) => Object.keys(given.env))).toEqual([["TOKEN"], [], []]);
  }),
);

it.live("runs so many commands at once and no more, and the rest as soon as one ends", () =>
  Effect.gen(function* () {
    const go = yield* Deferred.make<void>();
    const isFull = yield* Deferred.make<void>();
    let running = 0;
    let most = 0;
    const place = placeOf(() =>
      Effect.gen(function* () {
        running += 1;
        most = Math.max(most, running);
        if (running === 16) {
          yield* Deferred.succeed(isFull, undefined);
        }
        yield* Deferred.await(go);
        running -= 1;
        return { output: "done\n", exitCode: 0 };
      }),
    );
    const bash = makeBashTool({
      slots: yield* commandSlots,
      keep: (path) => Effect.succeed(`in ${path}`),
      placeOf: () => Effect.succeed(place),
      commitsFor: () => Effect.undefined,
      insteadOfLogin: Effect.succeed(new Map()),
      give: () => Effect.succeed(TOKEN),
    });
    const all = yield* Effect.forkChild(
      Effect.forEach(
        Array.from({ length: 40 }, (_, index) => callOf(String(index))),
        (call) => bash.run({ command: "ls" }, call),
        { concurrency: "unbounded" },
      ),
    );
    yield* waitFor("as many commands as may run")(Deferred.await(isFull));
    yield* Deferred.succeed(go, undefined);
    const seen = { answers: (yield* Fiber.join(all)).length, most };

    expect(seen).toEqual({ answers: 40, most: 16 });
  }),
);

it.effect("tells of no silence of a command that is meant to be silent, unless it waits for what a person types", () =>
  Effect.gen(function* () {
    const told: Array<string> = [];
    const place = placeOf(({ command, isInteractive }, { callId }) =>
      Effect.flatMap(Tool.CallSilences, (around) =>
        Effect.succeed({ output: "done\n", exitCode: 0 }).pipe(
          around({ callId, command, since: 0, printed: "", isInteractive }),
        ),
      ),
    );
    const bash = makeBashTool({
      slots: yield* commandSlots,
      keep: (path) => Effect.succeed(`in ${path}`),
      placeOf: () => Effect.succeed(place),
      commitsFor: () => Effect.undefined,
      insteadOfLogin: Effect.succeed(new Map()),
      give: () => Effect.succeed(TOKEN),
    });
    const inputs = [
      { command: "build", background: true },
      { command: "serve", background: true, silent: true },
      { command: "login", background: true, silent: true, interactive: true },
    ];
    yield* Effect.forEach(inputs, (input) => bash.run(input, callOf(input.command))).pipe(
      Effect.provideService(Tool.CallSilences, ({ command }) => (quiet) => {
        told.push(command);
        return quiet;
      }),
    );
    expect(told).toEqual(["build", "login"]);
  }),
);

/** Where each command stands at this question. */
const asking = (question: Tool.Question) =>
  placeOf(({ command, isInteractive }, { callId }) =>
    Effect.flatMap(Tool.CallSilences, (around) =>
      Effect.succeed({ output: "", exitCode: 0 }).pipe(
        around({ callId, command, since: 0, printed: "", isInteractive, question }),
      ),
    ),
  );

it.effect("says what its agent has for a login that Git wants, where there is something", () =>
  Effect.gen(function* () {
    const told: Array<Tool.Question | undefined> = [];
    const questions = [{ loginAt: "https://known.example" }, { loginAt: "https://other.example" }, {}];
    yield* Effect.forEach(
      questions,
      Effect.fnUntraced(function* (question) {
        const bash = makeBashTool({
          slots: yield* commandSlots,
          keep: (path) => Effect.succeed(`in ${path}`),
          placeOf: () => Effect.succeed(asking(question)),
          commitsFor: () => Effect.undefined,
          insteadOfLogin: Effect.succeed(new Map([["https://known.example", "Use this."]])),
          give: () => Effect.succeed(TOKEN),
        });
        yield* bash.run({ command: "git fetch" }, callOf("a"));
      }),
    ).pipe(
      Effect.provideService(Tool.CallSilences, ({ question }) => (quiet) => {
        told.push(question);
        return quiet;
      }),
    );
    expect(told).toEqual([{ loginAt: "https://known.example", instead: "Use this." }, ...questions.slice(1)]);
  }),
);
