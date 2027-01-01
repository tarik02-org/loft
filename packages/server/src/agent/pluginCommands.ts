import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import type { Commands, Options } from "@loft/plugin/server/Commands";
import * as JsonText from "@loft/utils/JsonText";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import type * as ChildProcess from "effect/process/ChildProcess";
import * as Spawner from "effect/process/ChildProcessSpawner";
import * as Option from "effect/Option";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import type { AccessCall } from "../access/Access.ts";
import { Access } from "../access/Access.ts";
import { hiddenIn, NOTHING_GIVEN } from "../credentials/given.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { quoted } from "../environments/linkScript.ts";
import { failed, openPipes } from "./commandPipes.ts";
import { checkDeed } from "./holding.ts";
import { Places } from "./Places.ts";
import { InSandbox } from "./sandbox.ts";
import type { makeThreadCredentials } from "./threadCredentials.ts";

const output = (option: ChildProcess.CommandOptions["stdout"]) =>
  typeof option === "object" && !Sink.isSink(option) ? (option.stream ?? "pipe") : (option ?? "pipe");

const stage = Effect.fnUntraced(function* ({ command, args, options }: ChildProcess.StandardCommand, durable: boolean) {
  const { cwd, env, extendEnv, stdin, stdout, stderr, shell, ...rest } = options;
  if (durable && Object.entries(options).some(([key, value]) => key !== "cwd" && value !== undefined)) {
    return yield* Tool.failed("A kept terminal takes only cwd. Use the scoped spawner for streams and other options.");
  }
  if (shell || Object.values(rest).some((value) => value !== undefined)) {
    return yield* Tool.failed(
      "Use cwd, env, extendEnv and pipes only. For a shell pass bash and its -c argument explicitly.",
    );
  }

  const argv = [command];
  for (const word of args) {
    if (typeof word !== "string") {
      return yield* Tool.failed("Pass credentials by name, never in arguments.");
    }
    argv.push(word);
  }
  if (!command || argv.some((word) => word.includes("\0")) || cwd?.includes("\0")) {
    return yield* Tool.failed("Give a program and leave out zero bytes.");
  }

  const variables: Record<string, string> = {};
  for (const [key, value] of Object.entries(env ?? {})) {
    if (typeof value !== "string" || key.includes("=") || key.includes("\0") || value.includes("\0")) {
      return yield* Tool.failed("Give plain environment variables. Pass credentials by name.");
    }
    variables[key] = value;
  }

  const input = typeof stdin === "object" && !Stream.isStream(stdin) ? stdin : { stream: stdin ?? "pipe" };
  const out = output(stdout);
  const err = output(stderr);
  if (
    input.encoding !== undefined ||
    (!Stream.isStream(input.stream) && input.stream !== "pipe" && input.stream !== "ignore") ||
    [out, err].some((one) => one !== "pipe" && one !== "ignore" && !Sink.isSink(one))
  ) {
    return yield* Tool.failed("Use byte streams, sinks, pipe or ignore. Host file descriptors are unavailable.");
  }
  return {
    cwd,
    argv,
    env: variables,
    inheritEnv: env === undefined || extendEnv === true,
    stdin: input.stream,
    endOnDone: input.endOnDone ?? true,
    stdout: out,
    stderr: err,
  };
});

type Source = "stdout" | "stderr" | "all";

const stagesOf = Effect.fnUntraced(function* (command: ChildProcess.Command, durable: boolean) {
  const all: Array<Effect.Success<ReturnType<typeof stage>> & { readonly from: Source | undefined }> = [];
  function* visit(one: ChildProcess.Command, from?: Source): Effect.fn.Return<void, Tool.ToolFailure> {
    if (one._tag === "StandardCommand") {
      const part = yield* stage(one, durable);
      if ((from === "stdout" && Sink.isSink(part.stderr)) || (from === "stderr" && Sink.isSink(part.stdout))) {
        return yield* Tool.failed("A pipeline cannot discard an output sink. Forward both streams with from: all.");
      }
      all.push({ ...part, from });
      return;
    }
    if (durable) {
      return yield* Tool.failed("A kept terminal takes a single command, not a pipeline.");
    }
    const { from: source = "stdout", to = "stdin" } = one.options;
    if (to !== "stdin" || (source !== "stdout" && source !== "stderr" && source !== "all")) {
      return yield* Tool.failed("Pipe stdout, stderr or all to stdin.");
    }
    yield* visit(one.left, source);
    yield* visit(one.right, from);
  }
  yield* visit(command);
  return all;
});

export const makePluginCommands = Effect.fn("makePluginCommands")(function* (
  give: Effect.Success<ReturnType<typeof makeThreadCredentials>>["give"],
  slots: Semaphore.Semaphore,
) {
  const access = yield* Access;
  const { named } = yield* Places;
  const programs = yield* EnvironmentPrograms;

  return (id: AccessCall, call: Tool.ToolCall, mayRepeat: boolean, isLost: boolean): Commands => {
    // A call has one approval slot per target. Serialize checks, not processes.
    const checking = Semaphore.makeUnsafe(1);
    let kept = false;
    let execution = 0;

    const bind = Effect.fnUntraced(function* ({ at, credentials = {} }: Options) {
      const place = yield* named(id.threadId, at, true);
      const target = place.programs;
      if (!target) {
        return yield* Tool.failed("Name an attached environment with `at`.");
      }
      const { environment } = target;
      const wanted = { ...credentials };
      const authorize = Effect.fnUntraced(
        function* (command: ChildProcess.Command, durable: boolean, timeoutSeconds?: number) {
          const caller = Option.getOrUndefined(yield* Effect.serviceOption(Caller));
          if (caller?.commands !== commands) {
            return yield* Tool.failed("Get Commands in the current tool call.");
          }
          if (!durable && isLost) {
            return yield* Tool.failed(Tool.CUT_OFF);
          }
          const stages = yield* stagesOf(command, durable);
          const detail = JsonText.of({
            environment: environment.id,
            durable,
            ...(durable ? {} : { execution: ++execution }),
            credentials: wanted,
            ...(timeoutSeconds === undefined ? {} : { timeoutSeconds }),
            stages: stages.map(({ cwd, stdin, stdout, stderr, ...rest }) => ({
              ...rest,
              cwd: target.folder(cwd),
              stdin: Stream.isStream(stdin) ? "stream" : stdin,
              stdout: Sink.isSink(stdout) ? "sink" : stdout,
              stderr: Sink.isSink(stderr) ? "sink" : stderr,
            })),
          });

          const begun = durable && (yield* place.begun(id.callId));
          if (!begun) {
            yield* place.canBeUsed;
          }
          const { inSandbox = false } = yield* checkDeed(access, id, place, { kind: "command.run", at, detail });
          const given = begun
            ? NOTHING_GIVEN
            : yield* give(id.callId, wanted, {
                detail: `At ${place.name}: ${detail}`,
                place: { name: place.name, gives: place.gives.filter((way) => way === "environment") },
              });

          const current = yield* named(id.threadId, place.name, true);
          if (
            current.programs?.environment.id !== environment.id ||
            !Equal.equals(current.programs.environment.target, environment.target) ||
            !Equal.equals(current.gives, place.gives) ||
            stages.some(({ cwd }) => current.programs?.folder(cwd) !== target.folder(cwd))
          ) {
            return yield* Tool.failed("The environment or folder changed. Call again.");
          }
          if (!begun) {
            yield* current.canBeUsed;
          }
          return { stages, detail, inSandbox, given };
        },
        Semaphore.withPermits(checking, 1),
      );
      return { place, target, environment, authorize };
    });

    const spawnIn = ({ authorize, target, environment }: Effect.Success<ReturnType<typeof bind>>) => {
      const launch = Effect.fnUntraced(function* (command: ChildProcess.Command) {
        yield* Semaphore.takeScoped(slots, 1);
        const { stages, inSandbox, given } = yield* authorize(command, false);
        yield* Effect.acquireRelease(yield* Tool.CallNeedsEnd, (undo) => Effect.sync(undo));
        yield* target.wake;
        const hidden = hiddenIn(given);
        const env = Record.map(given.env, Redacted.value);

        const prepared = yield* Effect.forEach(
          stages,
          Effect.fnUntraced(function* (part) {
            const within = yield* Effect.provideService(target.prepare(part.cwd), InSandbox, inSandbox);
            if (
              within.length > 0 &&
              (!part.inheritEnv || Object.keys(part.env).length > 0 || Object.keys(env).length > 0)
            ) {
              return yield* Tool.failed(
                "An isolated command cannot override the launcher's environment. Set variables inside the program instead.",
              );
            }
            return { part, within };
          }),
        );

        const handles: Array<Spawner.ChildProcessHandle> = [];
        let input: Spawner.ChildProcessHandle["stdout"] | undefined;
        for (const { part, within } of prepared) {
          const start = {
            cwd: target.folder(part.cwd),
            argv: [...within, ...part.argv],
            env: { ...part.env, ...env },
          };
          const handle = yield* openPipes(programs.open, environment, start, hidden, {
            ...part,
            isIntermediate: part.from !== undefined,
            stdin: input ?? part.stdin,
            stdout: part.from === "stderr" ? "ignore" : part.stdout,
            stderr: part.from === "stdout" ? "ignore" : part.stderr,
          });
          handles.push(handle);
          if (part.from !== undefined) {
            input = handle[part.from];
          }
        }

        const first = yield* Effect.orDie(Effect.fromNullishOr(handles[0]));
        const last = yield* Effect.orDie(Effect.fromNullishOr(handles.at(-1)));
        return first === last
          ? last
          : Spawner.makeHandle({
              ...last,
              stdin: first.stdin,
              kill: (signal) => Effect.forEach(handles, (handle) => handle.kill(signal), { discard: true }),
            });
      });
      return Spawner.make(
        Effect.fn("Commands.spawn")(function* (command) {
          const scope = yield* Scope.fork(yield* Effect.scope);
          const spawned = yield* launch(command).pipe(
            Scope.provide(scope),
            Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
            Effect.catchTag("ToolFailure", (error) => Effect.fail(failed(error.message, error.isRefused))),
          );
          // A long-lived scope may spawn many programs in turn. Release its slot and wake lease at exit.
          yield* Effect.exit(spawned.exitCode).pipe(
            Effect.flatMap((exit) => Scope.close(scope, exit)),
            Effect.forkScoped,
          );
          return spawned;
        }),
      );
    };

    const commands: Commands = {
      spawner: (options = {}) => Effect.map(bind(options), spawnIn),

      startOrAttach: Effect.fnUntraced(function* (command, options = {}) {
        if (!mayRepeat || kept) {
          return yield* Tool.failed("Use one kept command per repeatable call. Set mayRepeat on the tool.");
        }
        kept = true;
        const { timeoutSeconds } = options;
        if (timeoutSeconds !== undefined && (!Number.isFinite(timeoutSeconds) || timeoutSeconds <= 0)) {
          return yield* Tool.failed("Give a positive timeout in seconds.");
        }
        const { place, authorize } = yield* bind(options);
        const { stages, detail, inSandbox, given } = yield* authorize(command, true, timeoutSeconds);
        const part = yield* Effect.orDie(Effect.fromNullishOr(stages[0]));
        const end = yield* place
          .run(
            {
              operation: detail,
              command: `exec -- ${part.argv.map(quoted).join(" ")}`,
              shell: "bash",
              cwd: part.cwd,
              timeoutSeconds,
              given,
              isInteractive: false,
            },
            call,
          )
          .pipe(Effect.provideService(InSandbox, inSandbox), Semaphore.withPermits(slots, 1));
        return { ...end, output: TerminalText.tail(end.output) };
      }),
    };
    return commands;
  };
});
