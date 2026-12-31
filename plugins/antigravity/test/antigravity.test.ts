// @module-tag database

import { forFile } from "@loft/domain/testing/forFile";
import type { OpenOptions } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import { begin, call, makeKept, newSession, settingsFor, until } from "@loft/engine/testing/kit";
import type { Kept } from "@loft/engine/testing/kit";
import { boat } from "@loft/plugin/testing/environmentHere";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { describe, expect, it } from "@effect/vitest";

import { makeAntigravity } from "../src/server/plugin.ts";
import { hasProgram } from "../src/testing/account.ts";
import { Api, makeHarness, MODEL_THERE, There, WithProgram } from "./host.ts";

// `docs/internals/harnesses.md`. The contract of engines is kept too: `contract.test.ts`.

const runtime = await forFile(Layer.build(WithProgram));
const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof WithProgram> | Scope.Scope>) =>
  Effect.provideContext(Effect.scoped(effect), runtime);

const settings = settingsFor(MODEL_THERE);
const resumes = (kept: Kept): Partial<OpenOptions> => ({
  from: { _tag: "Resume", native: kept.native() },
  unsure: { messages: [], items: kept.events.flatMap((event) => ("nativeId" in event ? [event.nativeId] : [])) },
});
const ends = (kept: Kept) => kept.events.filter((event) => event._tag === "Ended");
const answers = (kept: Kept) =>
  kept.items().flatMap((content) => (content._tag === "Assistant" && content.text !== "" ? [content.text] : []));
const decodeTools = Schema.decodeUnknownSync(Schema.Array(Schema.Struct({ name: Schema.String })));
const echo = Tool.make({
  name: "echo",
  description: "Says it",
  input: Schema.Struct({}),
  run: () => Effect.succeed("hi"),
});

describe("the state of an Antigravity", () => {
  it.live("comes with what a person types to sign in, which stays in its own folder", () =>
    Effect.gen(function* () {
      const { program } = yield* run(makeAntigravity());
      expect(program.signIn({ folder: "~/account", program: "antigravity" })).toMatchObject({
        program: "antigravity",
        args: "login --no-browser",
        env: { HOME: "~/account/home", AGY_CLI_FORCE_FILE_TOKEN_STORAGE: "1" },
      });
    }),
  );

  it.live.skipIf(!hasProgram)("has its models once somebody has signed in, each once, with its efforts", () =>
    Effect.gen(function* () {
      const { ready, signedOut, asked } = yield* run(
        Effect.gen(function* () {
          const { program } = yield* makeAntigravity();
          return {
            ready: yield* program.look(yield* There),
            signedOut: yield* program.look(yield* makeHarness()),
            asked: (yield* Api).requests.length,
          };
        }),
      );
      const version = expect.stringMatching(/^1\./);
      expect(ready.state).toEqual({ _tag: "Ready", version, plan: null, until: null });
      expect(ready.models).toContainEqual({
        id: "gemini-4-neon",
        name: "Gemini 4 Neon",
        made: "google/gemini-4-neon",
        efforts: expect.arrayContaining(["low", "medium", "high", "xhigh"]),
      });
      const names = ready.models?.map(({ id }) => id) ?? [];
      expect(new Set(names).size).toBe(names.length);
      expect(signedOut).toEqual({ state: { _tag: "SignedOut", version } });
      expect(asked).toBe(0);
    }),
  );
});

describe.skipIf(!hasProgram)("a session in an Antigravity", () => {
  it.live("has the instructions and the tools of Loft, and of its own only three that have nothing to show", () =>
    Effect.gen(function* () {
      const { body, shown } = yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeAntigravity();
          const kept = makeKept();
          const { say } = yield* begin(engine, kept, { settings, tools: [echo] });
          yield* say("hello");
          const asked = (yield* Api).requests.at(-1)?.body;
          yield* say(call("list_resources", { ServerName: "loft_tools" }));
          return { body: asked, shown: kept.items().find((content) => content._tag === "ToolResult") };
        }),
      );
      const tools = decodeTools(body?.["tools"]);
      expect(tools.map(({ name }) => name).toSorted()).toEqual([
        "list_resources",
        "loft_echo",
        "loft_read_rest",
        "manage_task",
        "read_resource",
      ]);
      // Nothing of the program's own is in front of it, nor behind.
      expect(body?.["system"]).toMatch(
        /^<System Prompt>\nBe kind\.\n\n[^\n]*another machine[^\n]*\n+<\/System Prompt>$/,
      );
      expect(shown).toMatchObject({ name: "list_resources", text: expect.not.stringMatching(/uri/i) });
    }),
  );

  it.live("hands out a long answer in pieces, so that the agent can read all of it", () =>
    Effect.gen(function* () {
      const whole = Array.from({ length: 1500 }, (_, index) => `${index}: рядок і line`).join("\n");
      const texts = yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeAntigravity();
          const kept = makeKept();
          const print = Tool.make({
            name: "print",
            description: "Prints a lot",
            input: Schema.Struct({}),
            run: () => Effect.succeed(whole),
          });
          const { say } = yield* begin(engine, kept, { settings, tools: [print] });
          yield* say(call("print"));
          const pieces: Array<string> = [];
          for (let from: number | undefined = 0; from !== undefined;) {
            yield* say(call("read_rest", { answer: 1, from }));
            const last = kept.items().findLast((content) => content._tag === "ToolResult");
            const [piece = "", next] = (last?._tag === "ToolResult" ? last.text : "").split("\n\n[");
            pieces.push(piece);
            from = next === undefined ? undefined : Number(/from (?<at>\d+)/.exec(next)?.groups?.["at"]);
          }
          const seen = (yield* Api).requests.map(({ body }) => JSON.stringify(body["messages"]));
          return { pieces, seen, shown: kept.items().find((content) => content._tag === "ToolResult") };
        }),
      );
      expect(texts.pieces.join("")).toBe(whole);
      expect(texts.pieces.length).toBeGreaterThan(2);
      // The person has it whole, and the program has cut none of it by itself.
      expect(texts.shown).toMatchObject({ text: whole });
      expect(texts.seen.join("\n")).toContain("read_rest has them, with answer 1 from ");
      expect(texts.seen.join("\n")).not.toContain("output was truncated");
    }),
  );

  it.live("goes on after a cut with the half of an answer that the agent had said", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      yield* run(
        Effect.gen(function* () {
          const { halt } = yield* Api;
          const { engine } = yield* makeAntigravity();
          const id = newSession();
          const goOn = yield* halt;
          const first = yield* Scope.fork(yield* Effect.scope);
          const one = yield* Scope.provide(begin(engine, kept, { settings, id }), first);
          yield* one.submit("one two three four five six ".repeat(10).trim(), "m1");
          yield* until("the first words", () => kept.lives.some(({ partial }) => partial !== null));
          yield* Scope.close(first, Exit.void);
          yield* goOn;
          const { say, session } = yield* begin(engine, kept, { settings, id, ...resumes(kept) });
          // It has the message, so that only the restart is told.
          expect(session.held.has("user:m1")).toBe(true);
          expect(session.carryOn).toBeUndefined();
          yield* say("?", "m2");
        }),
      );
      expect(answers(kept).at(-1)).toMatch(/one two three.*\| \?/s);
      expect(ends(kept)).toMatchObject([{ state: "done" }]);
    }),
  );

  it.live("does not hold a result that the agent never got", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const held = yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeAntigravity();
          const id = newSession();
          const begun = yield* Deferred.make<void>();
          const stay = Tool.make({
            name: "stay",
            description: "Waits",
            input: Schema.Struct({}),
            run: () => Effect.andThen(Deferred.succeed(begun, undefined), Effect.never),
          });
          const first = yield* Scope.fork(yield* Effect.scope);
          const one = yield* Scope.provide(begin(engine, kept, { settings, id, tools: [echo, stay] }), first);
          yield* one.submit(`${call("echo")}\nthen ${call("stay")}`, "m1");
          yield* Deferred.await(begun);
          yield* Scope.close(first, Exit.void);
          const { session } = yield* begin(engine, kept, { settings, id, tools: [echo, stay], ...resumes(kept) });
          return kept.events.flatMap((event) =>
            event._tag === "Item" ? [[event.content._tag, session.held.has(event.nativeId)] as const] : [],
          );
        }),
      );
      expect(held).toEqual([
        ["Assistant", true],
        ["ToolResult", true],
        ["Assistant", true],
      ]);
    }),
  );

  it.live("runs each call once, also where the same one was cut off at the end of the turn before", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const [times, once] = [12, call("echo")];
      yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeAntigravity();
          const { say } = yield* begin(engine, kept, { settings: { ...settings, maxSteps: 2 }, tools: [echo] });
          // The third one may be asked for, and is cut off as it begins.
          const turns = Effect.suspend(() => Effect.andThen(say(`${once}\nthen ${once}\nthen ${once}`), say(once)));
          yield* Effect.repeat(turns, { times: times - 1 });
        }),
      );
      expect(ends(kept).map(({ state }) => state)).toEqual(
        Array.from({ length: times }, () => ["failed", "done"]).flat(),
      );
      expect(kept.items().filter((content) => content._tag === "ToolResult")).toHaveLength(3 * times);
    }),
  );

  it.live("ends at a limit of the service, and says until when, or that the sign-in counts no more", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const from = Date.now();
      yield* run(
        Effect.gen(function* () {
          const { refusals } = yield* Api;
          const { engine } = yield* makeAntigravity();
          const { say } = yield* begin(engine, kept, { settings });
          refusals.push({ status: 429, type: "rate_limit_error", message: "Enough for now", retryAfter: 7200 });
          yield* say("pears");
          refusals.push({ status: 401, type: "authentication_error", message: "Who are you" });
          yield* say("plums");
          yield* say("figs");
        }),
      );
      const [limited, refused, done] = ends(kept);
      expect(limited).toMatchObject({
        state: "failed",
        isUnable: true,
        reason: expect.stringContaining("Enough for now"),
      });
      const resetsAt = limited?.limit?.resetsAt ?? 0;
      expect(resetsAt).toBeGreaterThan(from + 7_100_000);
      expect(resetsAt).toBeLessThan(from + 7_300_000);
      expect(refused).toMatchObject({ state: "failed", isUnable: true, reason: expect.stringContaining("sign-in") });
      expect(done).toMatchObject({ state: "done" });
    }),
  );

  it.live("says that its machine cannot be reached, and gives the agent that message with the next one", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeAntigravity();
          const { say } = yield* begin(engine, kept, { settings });
          yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              boat.isAway = true;
            }),
            () => say("pears"),
            () =>
              Effect.sync(() => {
                boat.isAway = false;
              }),
          );
          yield* say("?");
        }),
      );
      expect(ends(kept)).toMatchObject([
        { state: "failed", reason: expect.stringContaining("nobody answers"), isUnable: true },
        { state: "done" },
      ]);
      expect(answers(kept)).toEqual([expect.stringMatching(/pears.*\?/s)]);
    }),
  );

  it.live("is deleted there when Loft forgets it, and nothing else is", () =>
    Effect.gen(function* () {
      const left = yield* run(
        Effect.gen(function* () {
          const [kept, other] = [makeKept(), makeKept()];
          const { engine } = yield* makeAntigravity();
          const path = yield* Path.Path;
          const folder = path.join((yield* There).folder, "home", ".gemini", "antigravity-cli", "conversations");
          const names = Effect.map((yield* FileSystem.FileSystem).readDirectory(folder), (all) =>
            all.filter((name) => name.endsWith(".db")),
          );
          yield* Effect.scoped(Effect.flatMap(begin(engine, other, { settings }), ({ say }) => say("stays")));
          const before = yield* names;
          yield* Effect.scoped(Effect.flatMap(begin(engine, kept, { settings }), ({ say }) => say("goes")));
          const both = yield* names;
          yield* engine.forget(kept.native());
          return { before, added: both.length - before.length, after: yield* names };
        }),
      );
      expect(left.added).toBe(1);
      expect(left.after.toSorted()).toEqual(left.before.toSorted());
    }),
  );
});
