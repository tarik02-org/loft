// @module-tag slow
// @module-tag database

import { call, settingsFor, until } from "@loft/engine/testing/kit";
import { ModelId } from "@loft/domain/Model";
import { forFile } from "@loft/domain/testing/forFile";
import { waitFor } from "@loft/domain/testing/waiting";
import type { EngineEvent, OpenOptions } from "@loft/engine/Engine";
import * as Tool from "@loft/engine/Tool";
import type { HarnessPlace } from "@loft/plugin/server/Harnesses";
import { boat } from "@loft/plugin/testing/environmentHere";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { describe, expect, it } from "@effect/vitest";

import { makeClaudeCode } from "../src/server/claudeCode.ts";
import { hasProgram } from "../src/testing/hasProgram.ts";
import { MODEL_THERE, NO_REGISTRY } from "./host.ts";
import { MODEL } from "./kit.ts";
import { Api, engineOf, makeKept, newId, SETTINGS, talk, There, WithProgram } from "./talk.ts";
import type { Kept } from "./talk.ts";

// `docs/internals/harnesses.md`, "Claude Agent". The contract of engines is kept there too: `contract.test.ts`.

const runtime = await forFile(Layer.build(WithProgram));
const run = <A, E>(effect: Effect.Effect<A, E, Layer.Success<typeof WithProgram> | Scope.Scope>) =>
  Effect.provideContext(Effect.scoped(effect), runtime);

const settings = settingsFor(MODEL_THERE);
const resumes = (kept: Kept): Partial<OpenOptions> => ({
  from: { _tag: "Resume", native: kept.native() },
  unsure: { messages: [], items: kept.events.flatMap((event) => ("nativeId" in event ? [event.nativeId] : [])) },
});
/** Where the program there keeps a session. */
const fileOf = Effect.fnUntraced(function* (kept: Kept) {
  const { folder } = yield* There;
  return (yield* Path.Path).join(folder, "claude", "projects", "loft", `${kept.native()}.jsonl`);
});
const stated = Effect.fnUntraced(function* (change: Partial<HarnessPlace> = {}) {
  const { program } = yield* makeClaudeCode(NO_REGISTRY);
  return yield* program.look({ ...(yield* There), ...change });
});
/** One that only says what version it is. */
const programSaying = Effect.fnUntraced(function* (version: string, status: string) {
  const fs = yield* FileSystem.FileSystem;
  const program = (yield* Path.Path).join(yield* fs.makeTempDirectoryScoped(), "claude");
  yield* fs.writeFileString(
    program,
    `#!/bin/sh\ncase $1 in --version) echo '${version} (Claude Code)';; auth) echo '${status}'; exit 1;; esac\n`,
    { mode: 0o755 },
  );
  return program;
});

/** The program is refused the list that has it. */
const unlistable: Tool.Tool = {
  ...Tool.make({ name: "echo", description: "", input: Schema.Struct({}), run: () => Effect.succeed("hi") }),
  get description(): string {
    throw new Error("No list");
  },
};

describe.skipIf(!hasProgram)("a program that does not take in the tools", () => {
  it.live("is not gone on with, and says why", () =>
    Effect.gen(function* () {
      const kept = makeKept();
      const why = yield* run(
        Effect.gen(function* () {
          const { session, submit } = yield* talk(yield* engineOf(), kept, { settings, tools: [unlistable] });
          yield* submit("pears");
          return yield* Effect.flip(session.settled).pipe(waitFor("the end of the program"));
        }),
      );
      expect(why).toMatchObject({ _tag: "EngineFailed", operation: "start" });
      expect(String(why.cause)).toContain("Loft's tools");
      expect(kept.answers()).toEqual([]);
    }),
  );
});

describe("the state of a Claude Code", () => {
  it.live("is that there is none, that it is too old, or that nobody has signed in", () =>
    Effect.gen(function* () {
      const states = yield* run(
        Effect.gen(function* () {
          return yield* Effect.forEach(
            [
              "/nowhere/claude",
              yield* programSaying("2.0.9", "{}"),
              yield* programSaying("99.1.0", '{"loggedIn":false}'),
            ],
            (program) => Effect.map(stated({ program }), ({ state }) => state),
          );
        }),
      );
      expect(states).toEqual([
        { _tag: "Missing" },
        { _tag: "TooOld", version: "2.0.9", least: expect.stringMatching(/^2\./) },
        { _tag: "SignedOut", version: "99.1.0" },
      ]);
    }),
  );

  it.live.skipIf(!hasProgram)(
    "has its version and its models, each with whose it is, and no request is made for that",
    () =>
      Effect.gen(function* () {
        const { look, asked } = yield* run(
          Effect.gen(function* () {
            const { requests } = yield* Api;
            const before = requests.length;
            return { look: yield* stated(), asked: requests.length - before };
          }),
        );
        expect(look.state).toMatchObject({ _tag: "Ready", version: expect.stringMatching(/^2\./) });
        expect(look.models).toContainEqual({
          id: "opus",
          name: "Opus",
          made: expect.stringMatching(/^anthropic\/claude-opus-/),
          efforts: expect.arrayContaining(["low", "high"]),
        });
        expect(look.models).toContainEqual(expect.objectContaining({ id: "fable", fast: true }));
        expect(look.models?.map(({ id }) => id)).not.toContain("default");
        expect(asked).toBe(0);
      }),
  );

  it.live("gives the shell its account folders", () =>
    Effect.gen(function* () {
      const { program } = yield* run(makeClaudeCode(NO_REGISTRY));
      expect(program.shell({ folder: "~/account", program: "claude" })).toMatchObject({
        program: "claude",
        env: { HOME: "~/account/home", CLAUDE_CONFIG_DIR: "~/account/claude" },
      });
    }),
  );
});

describe.skipIf(!hasProgram)("a session in a Claude Code", () => {
  it.live("asks for fast mode only until the person turns it off", () =>
    Effect.gen(function* () {
      const speeds = yield* run(
        Effect.gen(function* () {
          const { requests } = yield* Api;
          const fable = settingsFor(ModelId.make("boat/fable"));
          const { say, session } = yield* talk(yield* engineOf(), makeKept(), {
            settings: { ...fable, speed: "fast" },
          });
          yield* say("one");
          yield* session.configure({ ...fable, speed: "normal" });
          yield* say("two");
          return requests.slice(-2).map(({ body }) => body["speed"]);
        }),
      );
      expect(speeds).toEqual(["fast", undefined]);
    }),
  );

  it.live.each(["loft", "claudeCode"])(
    "has the tools of Loft alone, and names neither its folder nor the repository around it, with the prompt %s",
    (prompt) =>
      Effect.gen(function* () {
        const echo = Tool.make({
          name: "echo",
          description: "Says it",
          input: Schema.Struct({}),
          run: () => Effect.succeed("hi"),
        });
        const { asked, folder } = yield* run(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            const there = yield* There;
            // As in a home folder that is kept in git.
            yield* fs.makeDirectory(`${there.folder}/.git/objects`, { recursive: true });
            yield* fs.makeDirectory(`${there.folder}/.git/refs`, { recursive: true });
            yield* fs.writeFileString(`${there.folder}/.git/HEAD`, "ref: refs/heads/harbour\n");
            const { say } = yield* talk(yield* engineOf(), makeKept(), {
              settings: { ...settings, options: { prompt } },
              tools: [echo],
            });
            yield* say("hello");
            return { asked: (yield* Api).requests.at(-1)?.body, folder: there.folder };
          }),
        );
        expect(asked).toMatchObject({ model: "claude-opus-5-6", tools: [{ name: "mcp__loft__echo" }] });
        const read = JSON.stringify([asked?.["system"], asked?.["messages"]]);
        expect(read).not.toContain(folder);
        expect(read).not.toMatch(/git repository: true|gitStatus|harbour/);
        // Of what it says of its machine, this is left.
        expect(read).toContain(
          String.raw`\n - Primary working directory: /\n - Is a git repository: false\n - Platform: `,
        );
        expect(read).toContain("is not about the places where your tools work");
      }),
  );

  it.live("keeps what was said there, and not with Loft too", () =>
    Effect.gen(function* () {
      const { rows, file } = yield* run(
        Effect.gen(function* () {
          const kept = makeKept();
          const { say } = yield* talk(yield* engineOf(), kept, { settings });
          yield* say("the word is quince");
          const sql = yield* SqlClient.SqlClient;
          return {
            rows: yield* sql<{ entry: string }>`
              SELECT entry FROM plugin_claude.entries WHERE session_id = ${kept.native()}
              UNION ALL SELECT content FROM plugin_claude.messages WHERE session_id = ${kept.native()} AND content IS NOT NULL
            `,
            file: yield* (yield* FileSystem.FileSystem).readFileString(yield* fileOf(kept)),
          };
        }),
      );
      expect(rows.map(({ entry }) => entry).join()).not.toContain("quince");
      expect(file).toContain("quince");
    }),
  );

  it.live("goes on after a cut from the last that Loft has heard, whatever was written there since", () =>
    Effect.gen(function* () {
      const answer = yield* run(
        Effect.gen(function* () {
          const [kept, engine] = [makeKept(), yield* engineOf()];
          const first = yield* Scope.fork(yield* Effect.scope);
          const one = yield* Scope.provide(talk(engine, kept, { settings }), first);
          yield* one.say("pears");
          yield* Scope.close(first, Exit.void);
          // As if it had gone on by itself: what comes behind the end that Loft knows is not of this conversation.
          const fs = yield* FileSystem.FileSystem;
          const file = yield* fileOf(kept);
          const lines = (yield* fs.readFileString(file)).trimEnd().split("\n");
          const last = lines.findLast((line) => line.includes('"type":"assistant"')) ?? "";
          const uuid = /"uuid":"(?<uuid>[^"]+)"/.exec(last)?.groups?.["uuid"] ?? "";
          const unheard = last
            .replaceAll("pears", "plums")
            .replace(/"parentUuid":"[^"]+"/, `"parentUuid":"${uuid}"`)
            .replaceAll(`"uuid":"${uuid}"`, `"uuid":"${newId()}"`);
          yield* fs.writeFileString(file, `${[...lines, unheard].join("\n")}\n`);
          const { say } = yield* talk(engine, kept, { settings, ...resumes(kept) });
          yield* say("?");
          return kept.answers().at(-1);
        }),
      );
      expect(answer).toContain("pears | ?");
    }),
  );

  it.live("leaves a turn between two steps, and Loft has what the last call came to", () =>
    Effect.gen(function* () {
      const { results, requests, carriedOn, held } = yield* run(
        Effect.gen(function* () {
          const [kept, engine] = [makeKept(), yield* engineOf()];
          const go = yield* Deferred.make<void>();
          const began: Array<string> = [];
          const stay = Tool.make({
            name: "stay",
            description: "Waits",
            input: Schema.Struct({}),
            run: (_input, { callId }) =>
              Effect.andThen(
                Effect.sync(() => void began.push(callId)),
                Effect.as(Deferred.await(go), "stayed"),
              ),
          });
          const first = yield* Scope.fork(yield* Effect.scope);
          const one = yield* Scope.provide(talk(engine, kept, { settings, tools: [stay] }), first);
          yield* one.submit(call("stay"));
          yield* until("the call", () => began.length === 1);
          const before = (yield* Api).requests.length;
          yield* Effect.all([one.session.pause ?? Effect.void, Deferred.succeed(go, undefined)], {
            concurrency: "unbounded",
          }).pipe(waitFor("the rest"));
          yield* Scope.close(first, Exit.void);
          const two = yield* talk(engine, kept, { settings, tools: [stay], ...resumes(kept) });
          return {
            results: kept.results(),
            requests: (yield* Api).requests.length - before,
            carriedOn: yield* two.session.carryOn ?? Effect.succeed(true),
            held: kept.events.flatMap((event) =>
              event._tag === "Item" && event.content._tag === "ToolResult"
                ? [two.session.held.has(event.nativeId)]
                : [],
            ),
          };
        }),
      );
      expect(results).toMatchObject([{ name: "stay", text: "stayed" }]);
      // So the agent is told of it in a message.
      expect({ requests, carriedOn, held }).toEqual({ requests: 0, carriedOn: false, held: [false] });
    }),
  );

  it.live("is lost once it is gone there, so that what was said is handed over", () =>
    Effect.gen(function* () {
      const [broken, opened] = yield* run(
        Effect.gen(function* () {
          const [kept, engine] = [makeKept(), yield* engineOf()];
          const first = yield* Scope.fork(yield* Effect.scope);
          yield* (yield* Scope.provide(talk(engine, kept, { settings }), first)).say("pears");
          yield* Scope.close(first, Exit.void);
          yield* (yield* FileSystem.FileSystem).remove(yield* fileOf(kept));
          const again = talk(engine, kept, { settings, ...resumes(kept) });
          const second = yield* Effect.flip(Effect.scoped(Effect.flatMap(again, ({ say }) => say("?"))));
          return [second, yield* Effect.flip(Effect.scoped(again))];
        }),
      );
      expect(broken).toMatchObject({ _tag: "EngineFailed" });
      expect(opened).toMatchObject({ _tag: "SessionLost" });
    }),
  );

  it.live("says that its machine cannot be reached, as a provider that cannot answer", () =>
    Effect.gen(function* () {
      const ends = yield* run(
        Effect.gen(function* () {
          const kept = makeKept();
          const { say } = yield* talk(yield* engineOf(), kept, { settings });
          yield* Effect.acquireUseRelease(
            Effect.sync(() => {
              boat.isAway = true;
            }),
            () => say("hello"),
            () =>
              Effect.sync(() => {
                boat.isAway = false;
              }),
          );
          yield* say("again");
          return kept.ends();
        }),
      );
      expect(ends).toMatchObject([
        { state: "failed", reason: expect.stringContaining("nobody answers"), isUnable: true },
        // The first one is given to the next program too.
        { state: "done" },
        { state: "done" },
      ] satisfies ReadonlyArray<Partial<Extract<EngineEvent, { _tag: "Ended" }>>>);
    }),
  );

  it.live("does not go on with the key of a provider", () =>
    Effect.gen(function* () {
      const answers = yield* run(
        Effect.gen(function* () {
          const { say, session } = yield* talk(yield* engineOf(), makeKept(), { settings });
          // Nothing was said yet, so nobody has anything of it.
          const early = [yield* session.configure(SETTINGS), yield* session.configure(settings)];
          yield* say("hello");
          return [...early, yield* session.configure({ ...SETTINGS, model: { ...SETTINGS.model, id: MODEL } })];
        }),
      );
      expect(answers).toEqual(["now", "now", "later"]);
    }),
  );

  it.live("is deleted there when Loft forgets it", () =>
    Effect.gen(function* () {
      const there = yield* run(
        Effect.gen(function* () {
          const [kept, engine] = [makeKept(), yield* engineOf()];
          yield* Effect.scoped(Effect.flatMap(talk(engine, kept, { settings }), ({ say }) => say("hello")));
          const { exists } = yield* FileSystem.FileSystem;
          const file = yield* fileOf(kept);
          const before = yield* exists(file);
          yield* engine.forget(kept.native());
          return [before, yield* exists(file)];
        }),
      );
      expect(there).toEqual([true, false]);
    }),
  );
});
