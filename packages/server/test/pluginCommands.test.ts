// @module-tag database
import { OWN_STORE } from "@loft/domain/Credential";
import { onlyIn } from "@loft/domain/Zones";
import { Commands } from "@loft/plugin/server/Commands";
import * as PluginTool from "@loft/plugin/server/PluginTool";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Tools } from "@loft/plugin/server/Tools";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Tool from "@loft/engine/Tool";
import * as ChildProcess from "effect/process/ChildProcess";
import { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import * as Schema from "effect/Schema";
import { expect, layer } from "@effect/vitest";

import { disconnected, openPipes } from "../src/agent/commandPipes.ts";
import { unavailable } from "../src/environments/failures.ts";
import { Terminals } from "../src/terminals/Terminals.ts";
import { Requests } from "../src/access/Requests.ts";
import { AgentRunner } from "../src/agent/AgentRunner.ts";
import { call, linesIn, programEnd, resultOf } from "./support/plain.ts";
import { Folders } from "../src/folders/Folders.ts";
import { Threads } from "../src/threads/Threads.ts";
import { makeKeychain } from "../src/keychain/keychain.ts";
import { askedBy, environment, thread, zone, start, settled } from "./support/loft/acting.ts";
import { LoftTest, LoftThatStops, onServer, restart } from "./support/loft/loftTest.ts";
import { FREE_CREDENTIALS, ofOwn, zoneSays } from "./support/policies.ts";
import { ask } from "./support/tools.ts";

const makeProbe = (restarted = false) =>
  ServerPlugin.make({
    id: "probe",
    name: "Probe",
    description: "",
    layer: Tools.add({
      instructions: "",
      tools: [
        PluginTool.make({
          name: "print",
          category: "read",
          description: "",
          input: Schema.Struct({
            at: Schema.optionalKey(Schema.String),
            cwd: Schema.optionalKey(Schema.String),
            command: Schema.optionalKey(Schema.String),
            pipeline: Schema.optionalKey(Schema.Boolean),
            durable: Schema.optionalKey(Schema.Boolean),
            input: Schema.optionalKey(Schema.String),
            twice: Schema.optionalKey(Schema.Boolean),
            executable: Schema.optionalKey(Schema.String),
            reuseScope: Schema.optionalKey(Schema.Boolean),
            firstLine: Schema.optionalKey(Schema.Boolean),
            dialogue: Schema.optionalKey(Schema.Boolean),
            word: Schema.optionalKey(Schema.String),
            credentials: Schema.optionalKey(Schema.Record(Schema.String, Schema.String)),
            timeout: Schema.optionalKey(Schema.Finite),
          }),
          mayRepeat: true,
          run: Effect.fnUntraced(function* ({
            input,
            twice,
            executable,
            reuseScope,
            firstLine,
            dialogue,
            command,
            word = "",
            pipeline,
            durable,
            cwd,
            timeout,
            ...options
          }) {
            const commands = yield* Commands;
            const single =
              command === undefined
                ? ChildProcess.make("printf", ["%s", word], { cwd })
                : ChildProcess.make("bash", ["-c", command], {
                    cwd,
                    ...(input === undefined
                      ? {}
                      : {
                          stdin: Stream.make(new TextEncoder().encode(input)),
                          env: { GREETING: "hello" },
                          extendEnv: true,
                        }),
                  });
            const next = firstLine
              ? ChildProcess.make("head", ["-1"])
              : options.credentials
                ? ChildProcess.make("bash", ["-c", 'test "$(cat)" = "$TOKEN" && echo matched'])
                : ChildProcess.make("tr", ["a-z", "A-Z"]);
            const program = pipeline ? single.pipe(ChildProcess.pipeTo(next)) : single;
            if (durable) {
              const entries = Object.entries(options.credentials ?? {}).toSorted(([a], [b]) => a.localeCompare(b));
              const credentials = Object.fromEntries(restarted ? entries : entries.toReversed());
              const result = yield* commands.startOrAttach(program, { ...options, credentials });
              return `kept ${result.exitCode}:${result.output.trim()}`;
            }
            const spawner = yield* commands.spawner(options);
            if (executable) {
              return yield* spawner.string(ChildProcess.make(executable, [])).pipe(Effect.mapError(Tool.toFailure));
            }
            if (reuseScope) {
              return yield* Effect.gen(function* () {
                for (let i = 0; i < 16; i++) {
                  const handle = yield* spawner.spawn(program);
                  yield* handle.exitCode;
                }
                const last = yield* spawner.spawn(program);
                yield* last.exitCode;
                const late = yield* Effect.match(Stream.run(Stream.make(new Uint8Array(1)), last.stdin), {
                  onFailure: (error) => error.reason._tag,
                  onSuccess: () => "accepted",
                });
                return `${yield* last.isRunning}:${late}`;
              }).pipe(Effect.scoped, Effect.mapError(Tool.toFailure));
            }
            if (firstLine) {
              return yield* spawner
                .streamLines(program)
                .pipe(Stream.take(1), Stream.mkString, Effect.mapError(Tool.toFailure));
            }
            if (input !== undefined) {
              return yield* spawner.lines(program).pipe(
                Effect.map((lines) => lines.join(" ")),
                Effect.mapError(Tool.toFailure),
              );
            }
            const run = Effect.gen(function* () {
              const handle = yield* program;
              if (dialogue) {
                const prompt = yield* Stream.mkString(
                  options.credentials
                    ? Stream.take(Stream.splitLines(Stream.decodeText(handle.stderr)), 1)
                    : Stream.decodeText(Stream.take(handle.stderr, 1)),
                );
                yield* Stream.run(Stream.make(new TextEncoder().encode(`${prompt}!`)), handle.stdin);
              }
              const [stdout, stderr, code] = yield* Effect.all(
                [
                  Stream.mkString(Stream.decodeText(handle.stdout)),
                  Stream.mkString(Stream.decodeText(handle.stderr)),
                  handle.exitCode,
                ],
                { concurrency: "unbounded" },
              );
              return stdout.length > 1000 ? `read ${stdout.length}` : `${code}:${stdout}:${stderr}`;
            }).pipe(
              Effect.provideService(ChildProcessSpawner, spawner),
              Effect.scoped,
              Effect.mapError(Tool.toFailure),
            );
            if (twice) {
              yield* run;
            }
            return yield* timeout === undefined
              ? run
              : Effect.timeoutOrElse(run, { duration: `${timeout} seconds`, orElse: () => Tool.failed("timed out") });
          }),
        }),
      ],
    }),
  });

const probe = makeProbe();
const tool = "probe__print";

layer(LoftTest({ plugins: [probe] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("passes literal arguments, and uses a shell only on request in this thread's environment", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      const { id, projectId } = yield* thread([env]);
      yield* (yield* Folders).add(projectId, { environmentId: env.id, path: env.cwd }, "person");
      expect(yield* ask(id, tool, { command: 'printf %s "$PWD"' })).toBe(`0:${env.cwd}:`);

      expect(yield* ask(id, tool, { executable: "loft-nonexistent-xyz" })).toContain("NotFound");
      expect(yield* ask(id, tool, { command: "exit 127" })).toBe("127::");
      const word = "$(echo wrong) * ' \"";
      expect(yield* ask(id, tool, { word })).toBe(`0:${word}:`);
      expect(
        yield* ask(id, tool, { at: env.name, cwd: env.cwd, command: 'printf %s "$PWD"; printf error >&2; exit 7' }),
      ).toBe(`7:${env.cwd}:error`);

      expect(yield* ask(id, tool, { word: "many words", pipeline: true })).toBe("0:MANY WORDS:");
      const other = yield* environment(zoneId);
      expect(yield* ask((yield* thread([other])).id, tool, { at: env.name, word })).toContain("not attached");
      expect(yield* ask((yield* thread([other, env])).id, tool, { word })).toContain("Say where");
      expect(yield* ask(id, tool, { at: "workspace", word })).toContain("not attached");
    }),
  );

  it.effect("feeds a live stdin and applies remote env before collecting lines", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      expect(yield* ask(id, tool, { dialogue: true, timeout: 5, command: "printf ready >&2; cat" })).toBe("0:ready!:");
      const command = 'read -r name; echo "$GREETING"; echo "$name"';
      expect(yield* ask(id, tool, { input: "from stdin\n", command, pipeline: true })).toBe("HELLO FROM STDIN");
      expect(yield* ask(id, tool, { input: "no", command: "touch unwanted", cwd: env.cwd, durable: true })).toContain(
        "only cwd",
      );
      expect(yield* (yield* FileSystem.FileSystem).exists(`${env.cwd}/unwanted`)).toBe(false);
    }),
  );

  it.effect("closes a live producer on early return and drains busy stderr", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      const command = "echo $$ > pid; head -c 1000000 /dev/zero >&2; echo ready; exec sleep 60";
      expect(yield* ask(id, tool, { cwd: env.cwd, command, firstLine: true })).toBe("ready");
      expect(yield* programEnd(`${env.cwd}/pid`)).toBe(true);
      expect(
        yield* ask(id, tool, {
          cwd: env.cwd,
          command: "echo $$ > producer; echo once; exec sleep 60",
          pipeline: true,
          firstLine: true,
        }),
      ).toBe("once");
      expect(yield* programEnd(`${env.cwd}/producer`)).toBe(true);
    }),
  );

  it.effect("releases command slots before the caller scope closes and refuses late writes", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      expect(yield* ask(id, tool, { word: "", reuseScope: true })).toBe("false:BadResource");
    }),
  );

  it.effect("bounds automatic input to a stage that is not reading", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      let written = 0;
      const handle = yield* openPipes(
        () =>
          Effect.succeed({
            pid: 100,
            write: (bytes) =>
              Effect.sync(() => {
                written += bytes.length;
              }),
            closeInput: Effect.void,
            kill: Effect.void,
            exited: Effect.never,
          }),
        env,
        { argv: ["test"] },
        [],
        {
          isIntermediate: false,
          inheritEnv: true,
          stdin: Stream.fromIterable(Array.from({ length: 10 }, () => new Uint8Array(1024 * 1024))),
          endOnDone: true,
          stdout: "pipe",
          stderr: "pipe",
        },
      );
      const failure = yield* Effect.flip(handle.exitCode);
      expect(failure.reason._tag).toBe("WouldBlock");
      expect(written).toBeLessThanOrEqual(8 * 1024 * 1024);
    }).pipe(Effect.scoped),
  );

  it.effect("reports a saturated pipe even if the exit is already known", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      let killed = false;
      const handle = yield* openPipes(
        (_env, _start, on) =>
          Effect.sync(() => {
            for (let i = 0; i < 256; i++) {
              on.stderr(new Uint8Array(16));
            }
            return {
              pid: 100,
              write: () => Effect.void,
              closeInput: Effect.void,
              kill: Effect.sync(() => {
                killed = true;
              }),
              exited: Effect.succeed(0),
            };
          }),
        env,
        { argv: ["test"] },
        [],
        { isIntermediate: false, inheritEnv: true, stdin: "pipe", endOnDone: true, stdout: "pipe", stderr: "pipe" },
      );
      expect((yield* Effect.flip(handle.exitCode)).reason._tag).toBe("WouldBlock");
      expect((yield* Effect.flip(Stream.runDrain(handle.stderr))).reason._tag).toBe("WouldBlock");
      expect(killed).toBe(true);
    }).pipe(Effect.scoped),
  );

  it.effect("reports denied access separately from transport failures", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      for (const reason of ["UnknownHostKey", "ChangedHostKey", "TurnedOff"] as const) {
        const error = yield* Effect.flip(disconnected("spawn", [])(unavailable(env, reason, "denied")));
        expect(error.reason._tag).toBe("PermissionDenied");
        expect(error.cause).toMatchObject({ _tag: "EnvironmentUnavailable", reason: { _tag: reason } });
      }
    }),
  );

  it.effect("keeps a safe typed cause without retrying an ambiguous launch", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const secret = "synthetic-test-secret";
      const failure = unavailable(env, "Away", `lost ${secret}`, new Error(secret));
      let attempts = 0;
      const error = yield* Effect.flip(
        openPipes(
          () => {
            attempts++;
            return Effect.fail(failure);
          },
          env,
          { argv: ["test"] },
          [secret],
          { isIntermediate: false, inheritEnv: true, stdin: "pipe", endOnDone: true, stdout: "pipe", stderr: "pipe" },
        ),
      );
      expect(attempts).toBe(1);
      expect(error.reason._tag).toBe("BadResource");
      expect(error.cause).toMatchObject({ _tag: "EnvironmentUnavailable", reason: { _tag: "Away" } });
      expect(error.message).not.toContain(secret);
      expect(JSON.stringify(error.cause)).not.toContain(secret);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps separate terminals for ordinary calls and codemode subcalls", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const created = yield* thread([env]);
      const job = { durable: true, command: "echo once >> count; echo done", cwd: env.cwd };
      expect(yield* ask(created.id, tool, job)).toContain("done");
      expect(yield* ask(created.id, tool, job)).toContain("done");
      const code = `const job=${JSON.stringify(job)};return await Promise.all([tools.probe__print(job),tools.probe__print(job)])`;
      expect(yield* ask(created.id, "codemode", { code })).toContain("done");
      const calls = (yield* (yield* Terminals).commands(created)).map((row) => row.callId);
      expect(new Set(calls).size).toBe(4);
      expect(calls.filter((id) => id?.includes("/c"))).toHaveLength(2);
      expect(yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/count`)).toBe("once\n".repeat(4));
    }),
  );

  it.effect("leaves nothing behind on Read only", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id, projectId } = yield* thread([env]);
      yield* (yield* Folders).add(projectId, { environmentId: env.id, path: env.cwd }, "person");
      yield* (yield* Threads).update(id, { level: "read" });

      expect(yield* ask(id, tool, { command: "echo ok", input: "" })).toContain("isolated");
      expect(yield* ask(id, tool, { command: "printf seen > temporary && cat temporary" })).toBe("0:seen:");
      expect(yield* (yield* FileSystem.FileSystem).exists(`${env.cwd}/temporary`)).toBe(false);
    }),
  );

  it.effect("ends the program when the agent stops", () =>
    Effect.gen(function* () {
      const env = yield* environment((yield* zone).id);
      const { id } = yield* thread([env]);
      const file = `${env.cwd}/pid`;
      yield* start(id, call(tool, { cwd: env.cwd, command: "echo $$ > pid; exec sleep 60" }));
      yield* linesIn(file, 1);
      yield* (yield* AgentRunner).stop(id);
      yield* settled(id, 0);
      expect(yield* programEnd(file)).toBe(true);
    }),
  );

  it.effect("does not run a forbidden command even from a read tool", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      const env = yield* environment(zoneId);
      yield* zoneSays(zoneId, ofOwn("commands", "always", env.name));
      const { id } = yield* thread([env]);
      yield* start(id, call(tool, { twice: true, command: "echo once >> log", cwd: env.cwd }));
      const first = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
      yield* (yield* Requests).answer(first.id, { _tag: "Approved" });
      const request = yield* Effect.fromNullishOr((yield* askedBy(id))[0]);
      expect(request.ask).toMatchObject({
        action: { kind: "command.run", target: env.name, detail: expect.stringContaining("echo once >> log") },
      });
      yield* (yield* Requests).answer(request.id, { _tag: "Declined" });
      expect(resultOf(yield* settled(id, 0))).toMatchObject({
        isError: true,
        text: expect.stringContaining("command.run"),
      });
      expect(yield* (yield* FileSystem.FileSystem).readFileString(`${env.cwd}/log`)).toBe("once\n");
    }),
  );

  it.effect("masks credential values in both streams, streams output and stops late programs", () =>
    Effect.gen(function* () {
      const { id: zoneId } = yield* zone;
      yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
      const ref = yield* (yield* makeKeychain()).create({
        store: OWN_STORE,
        name: "token",
        description: "",
        zones: onlyIn(zoneId),
        value: { _tag: "Secret", value: "made-up-value" },
      });
      const { id } = yield* thread([yield* environment(zoneId)]);
      expect(
        yield* ask(id, tool, { credentials: { TOKEN: ref }, command: 'printf %s "$TOKEN"; printf %s "$TOKEN" >&2' }),
      ).toBe("0:*************:*************");
      expect(yield* ask(id, tool, { credentials: { TOKEN: ref }, pipeline: true, command: 'printf %s "$TOKEN"' })).toBe(
        "0:matched\n:",
      );
      expect(yield* ask(id, tool, { command: "printf '%060000d' 1" })).toBe("read 60000");
      expect(
        yield* ask(id, tool, {
          dialogue: true,
          timeout: 2,
          credentials: { TOKEN: ref },
          command: "echo room >&2; cat",
        }),
      ).toBe("0:roo*!:");
      expect(yield* ask(id, tool, { command: "sleep 60", timeout: 1 })).toContain("timed out");
    }),
  );
});

layer(LoftThatStops({ plugins: [probe] }), { excludeTestServices: true, timeout: "1 minute" })((it) => {
  it.effect("reattaches to the same terminal across a restart and gives the plugin its output", () =>
    Effect.gen(function* () {
      const job = yield* onServer(
        Effect.gen(function* () {
          const zoneId = (yield* zone).id;
          yield* zoneSays(zoneId, ...FREE_CREDENTIALS);
          const ref = yield* (yield* makeKeychain()).create({
            store: OWN_STORE,
            name: "token",
            description: "",
            zones: onlyIn(zoneId),
            value: { _tag: "Secret", value: "synthetic-value" },
          });
          const env = yield* environment(zoneId);
          const { id } = yield* thread([env]);
          const file = `${env.cwd}/log`;
          const done = `${env.cwd}/done`;
          const command = "echo once >> log; echo before; while [ ! -e done ]; do sleep 0.1; done; echo after";
          expect(yield* ask(id, tool, { durable: true, pipeline: true, command, cwd: env.cwd })).toContain("single");
          expect(yield* (yield* FileSystem.FileSystem).exists(file)).toBe(false);
          yield* start(
            id,
            call(tool, { durable: true, command, cwd: env.cwd, credentials: { LONG_TOKEN: ref, KEY: ref } }),
          );
          yield* linesIn(file, 1);
          return { id, file, done };
        }),
      );
      yield* restart({ plugins: [makeProbe(true)] });
      const { id: threadId, file: log, done: finish } = job;
      yield* onServer(
        Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          yield* fs.writeFileString(finish, "done");
          const results = (yield* settled(threadId, 0)).flatMap(({ content }) =>
            content._tag === "ToolResult" ? [content.text] : [],
          );
          expect(results.at(-1)).toBe("kept 0:before\nafter");
          expect(yield* fs.readFileString(log)).toBe("once\n");
        }),
      );
    }),
  );
});
