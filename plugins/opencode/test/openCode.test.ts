// @module-tag database
import { forFile } from "@loft/domain/testing/forFile";
import { waitFor } from "@loft/domain/testing/waiting";
import type { OpenOptions } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import { begin, call, makeKept, newSession, settingsFor, until } from "@loft/engine/testing/kit";
import type { Kept } from "@loft/engine/testing/kit";
import { boat } from "@loft/plugin/testing/environmentHere";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect, it } from "@effect/vitest";

import { makeOpenCode } from "../src/server/plugin.ts";
import { endAccount, hasProgram } from "../src/testing/account.ts";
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
const echo = Tool.make({
  name: "echo",
  description: "Says it",
  input: Schema.Struct({}),
  run: () => Effect.succeed("hi"),
});

describe("the state of an OpenCode", () => {
  it.live.skipIf(!hasProgram)("has its models once somebody has set it up, and no request is made for that", () =>
    Effect.gen(function* () {
      const { ready, signedOut, asked } = yield* run(
        Effect.gen(function* () {
          const { program } = yield* makeOpenCode();
          const other = yield* makeHarness();
          return {
            ready: yield* program.look(yield* There),
            signedOut: yield* program.look(other),
            asked: (yield* Api).requests.length,
          };
        }),
      );
      const version = expect.stringMatching(/^2\./);
      expect(ready).toEqual({
        state: { _tag: "Ready", version, plan: null, until: null },
        models: [
          {
            id: "standin/claude-opus-5-6",
            name: "Opus",
            made: expect.stringContaining("claude-opus-5-6"),
            efforts: expect.arrayContaining(["low", "high"]),
          },
        ],
      });
      // Its maker offers some to everybody, which nobody here has asked for.
      expect(signedOut).toEqual({ state: { _tag: "SignedOut", version }, models: [] });
      expect(asked).toBe(0);
    }),
  );
});

describe.skipIf(!hasProgram)("a session in an OpenCode", () => {
  it.live("has the tools of Loft alone, and is told that they work elsewhere", () =>
    Effect.gen(function* () {
      const asked = yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeOpenCode();
          const { say } = yield* begin(engine, makeKept(), { settings, tools: [echo] });
          yield* say("hello");
          return (yield* Api).requests.at(-1)?.body;
        }),
      );
      expect(asked).toMatchObject({ model: "claude-opus-5-6", tools: [{ name: "loft_echo" }] });
      expect(JSON.stringify(asked?.["system"])).toMatch(/Be kind\..*not where your tools work/s);
    }),
  );

  it.live("goes on while Loft is away, and Loft has the whole of it afterwards", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const text = "one two three four five six ".repeat(10).trim();
      const carriedOn = yield* run(
        Effect.gen(function* () {
          const { halt } = yield* Api;
          const id = newSession();
          const goOn = yield* halt;
          yield* Effect.gen(function* () {
            const { engine } = yield* makeOpenCode();
            const { submit } = yield* begin(engine, kept, { settings, id });
            yield* submit(text, "m1");
            yield* until("the first words", () => kept.lives.some(({ partial }) => partial !== null));
          }).pipe(Effect.scoped);
          yield* goOn;
          const { engine } = yield* makeOpenCode();
          const { session } = yield* begin(engine, kept, { settings, id, ...resumes(kept) });
          const isIt = yield* session.carryOn ?? Effect.succeed(false);
          yield* waitFor("the end of the turn")(session.settled);
          return isIt;
        }),
      );
      expect(carriedOn).toBe(true);
      expect(answers(kept)).toEqual([expect.stringContaining(text)]);
      expect(ends(kept)).toMatchObject([{ state: "done" }]);
    }),
  );

  // What Loft does where OpenCode leaves one of them is in `inbox.test.ts`.
  it.live("answers each message that comes in the moment in which a turn ends", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const over = Tool.make({
        name: "over",
        description: "Says that the work is done",
        input: Schema.Struct({}),
        run: () => Effect.succeed({ text: "that was all", endsTurn: true }),
      });
      const times = 12;
      yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeOpenCode();
          const { say } = yield* begin(engine, kept, { settings, tools: [over] });
          yield* Effect.repeat(
            Effect.suspend(() => say(call("over"))),
            { times: times - 1 },
          );
        }),
      );
      expect(ends(kept).map(({ state }) => state)).toEqual(Array.from({ length: times }, () => "done"));
    }),
  );

  it.live("runs each call once, also where the same one was cut off at the end of the turn before", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const [times, once] = [12, call("echo")];
      yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeOpenCode();
          const { say } = yield* begin(engine, kept, { settings: { ...settings, maxSteps: 2 }, tools: [echo] });
          // The third one is asked for, and cut off as it begins.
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

  it.live("says that another Loft has the account", () =>
    Effect.gen(function* () {
      const [state] = yield* run(
        Effect.gen(function* () {
          const there = yield* There;
          yield* (yield* makeOpenCode()).program.look(there);
          const sql = yield* SqlClient.SqlClient;
          const account = `${there.environment.id} ${there.folder}`;
          const [before] = yield* sql<{ password: string }>`
            SELECT password FROM plugin_opencode.servers WHERE account = ${account}
          `;
          const use = (password: string) =>
            sql`UPDATE plugin_opencode.servers SET password = ${password} WHERE account = ${account}`;
          // As it is in the database of the other one.
          yield* use("another");
          const looked = yield* (yield* makeOpenCode()).program.look(there);
          yield* use(before?.password ?? "");
          return [looked.state];
        }),
      );
      expect(state).toEqual({ _tag: "Failed", detail: "Another Loft works with this account now." });
    }),
  );

  it.live("says that its machine cannot be reached, and gives the agent that message with the next one", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeOpenCode();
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

  it.live("starts another server where one is gone, and gives the agent the message that nobody could give it", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeOpenCode();
          const id = newSession();
          const first = yield* Scope.fork(yield* Effect.scope);
          const one = yield* Scope.provide(begin(engine, kept, { settings, id }), first);
          yield* one.say("pears", "m1");
          yield* endAccount((yield* There).folder);
          expect(yield* Effect.flip(one.say("?", "m2"))).toMatchObject({ _tag: "EngineFailed" });
          yield* Scope.close(first, Exit.void);
          // It has said that it keeps the message, so Loft says no more of that.
          const from = { _tag: "Resume", native: kept.native() } as const;
          const { session } = yield* begin(engine, kept, { settings, id, from });
          yield* waitFor("the end of the turn")(session.settled);
        }),
      );
      expect(answers(kept).at(-1)).toMatch(/pears.*\?/s);
      expect(ends(kept)).toMatchObject([{ state: "done" }, { state: "done" }]);
    }),
  );

  it.live("ends at a limit of the service, and says until when, or that the sign-in counts no more", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const from = Date.now();
      yield* run(
        Effect.gen(function* () {
          const { refusals } = yield* Api;
          const { engine } = yield* makeOpenCode();
          const { say } = yield* begin(engine, kept, { settings });
          refusals.push({ status: 429, type: "rate_limit_error", message: "Enough for now", retryAfter: 3600 });
          yield* say("pears");
          refusals.push({ status: 401, type: "authentication_error", message: "Who are you" });
          yield* say("plums");
          yield* say("figs");
        }),
      );
      const [limited, refused, done] = ends(kept);
      expect(limited).toMatchObject({ state: "failed", isUnable: true, reason: expect.stringContaining("limit") });
      const resetsAt = limited?.limit?.resetsAt ?? 0;
      expect(resetsAt).toBeGreaterThan(from + 3_500_000);
      expect(resetsAt).toBeLessThan(from + 3_700_000);
      expect(refused).toMatchObject({ state: "failed", isUnable: true, reason: expect.stringContaining("sign-in") });
      expect(done).toMatchObject({ state: "done" });
    }),
  );

  it.live("is deleted there when Loft forgets it", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const lost = yield* run(
        Effect.gen(function* () {
          const { engine } = yield* makeOpenCode();
          const first = yield* Scope.fork(yield* Effect.scope);
          const { say } = yield* Scope.provide(begin(engine, kept, { settings, tools: [echo] }), first);
          yield* say(call("echo"));
          yield* Scope.close(first, Exit.void);
          yield* engine.forget(kept.native());
          return yield* Effect.flip(Effect.scoped(begin(engine, kept, { settings, ...resumes(kept) })));
        }),
      );
      expect(ends(kept)).toMatchObject([{ state: "done" }]);
      expect(lost).toMatchObject({ _tag: "SessionLost" });
    }),
  );
});
