import * as Tool from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import type { Commands, Options } from "@loft/plugin/server/Commands";
import * as JsonText from "@loft/utils/JsonText";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Exit from "effect/Exit";
import type * as ChildProcess from "effect/process/ChildProcess";
import * as Spawner from "effect/process/ChildProcessSpawner";
import * as Option from "effect/Option";
import * as Order from "effect/Order";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import * as Sink from "effect/Sink";
import * as Stream from "effect/Stream";

import { sameTarget } from "../environments/EnvironmentConnections.ts";
import type { AccessCall } from "../access/Access.ts";
import { Access } from "../access/Access.ts";
import { hiddenIn, NOTHING_GIVEN } from "../credentials/given.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { quoted } from "../environments/linkScript.ts";
import { disconnected, rejected, openPipes } from "./commandPipes.ts";
import { checkDeed } from "./holding.ts";
import { Places } from "./Places.ts";
import { InSandbox } from "./sandbox.ts";
import type { ThreadCredentials } from "./threadCredentials.ts";

const output = (option: ChildProcess.CommandOptions["stdout"]) =>
  typeof option === "object" && !Sink.isSink(option) ? (option.stream ?? "pipe") : (option ?? "pipe");

type Source = "stdout" | "stderr" | "all";

const stage = Effect.fnUntraced(function* (
  { command, args, options }: ChildProcess.StandardCommand,
  durable: boolean,
  from: Source | undefined,
) {
  const { cwd, env, extendEnv, stdin, stdout, stderr, shell, ...rest } = options;
  if (durable && Object.entries(options).some(([key, value]) => key !== "cwd" && value !== undefined)) {
    return yield* Tool.failed("A kept terminal takes only cwd. Use the scoped spawner for streams and other options.");
  }
  if ((shell !== undefined && shell !== false) || Object.values(rest).some((value) => value !== undefined)) {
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
  if ((from === "stdout" && Sink.isSink(err)) || (from === "stderr" && Sink.isSink(out))) {
    return yield* Tool.failed("A pipeline cannot discard an output sink. Forward both streams with from: all.");
  }
  return {
    from,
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

type Stage = Effect.Success<ReturnType<typeof stage>>;
type Pipeline = Arr.NonEmptyArray<Stage>;

function* stagesOf(
  one: ChildProcess.Command,
  durable: boolean,
  from?: Source,
): Effect.fn.Return<Pipeline, Tool.ToolFailure> {
  if (one._tag === "StandardCommand") {
    return [yield* stage(one, durable, from)];
  }
  if (durable) {
    return yield* Tool.failed("A kept terminal takes a single command, not a pipeline.");
  }
  const { from: source = "stdout", to = "stdin" } = one.options;
  if (to !== "stdin" || (source !== "stdout" && source !== "stderr" && source !== "all")) {
    return yield* Tool.failed("Pipe stdout, stderr or all to stdin.");
  }
  const left = yield* stagesOf(one.left, false, source);
  const right = yield* stagesOf(one.right, false, from);
  if (right[0].stdin !== "pipe" || !right[0].endOnDone) {
    return yield* Tool.failed("The next program must take input from the pipe and close it on completion.");
  }
  return Arr.appendAll(left, right);
}

export type CommandsForCall = (id: AccessCall, call: Tool.ToolCall, mayRepeat: boolean, isLost: boolean) => Commands;

export const makePluginCommands = Effect.fn("makePluginCommands")(function* (
  give: ThreadCredentials["give"],
  slots: Semaphore.Semaphore,
) {
  const access = yield* Access;
  const { named } = yield* Places;
  const programs = yield* EnvironmentPrograms;

  const forCall: CommandsForCall = (id, call, mayRepeat, isLost) => {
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
      // A call recovered from jsonb may supply the same credentials in a different order.
      const wanted = Object.fromEntries(Object.entries(credentials).toSorted(([a], [b]) => Order.String(a, b)));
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
            !sameTarget(current.programs.environment.target, environment.target) ||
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

      const launch = Effect.fnUntraced(function* (command: ChildProcess.Command) {
        yield* Semaphore.takeScoped(slots, 1);
        const { stages, inSandbox, given } = yield* authorize(command, false);
        yield* Effect.acquireRelease(yield* Tool.CallNeedsEnd, (undo) => Effect.sync(undo));
        const hidden = hiddenIn(given);
        yield* target.wake.pipe(Effect.catchTag("EnvironmentUnavailable", disconnected("wake", hidden)));
        const env = Record.map(given.env, Redacted.value);

        const prepared = yield* Effect.forEach(
          stages,
          Effect.fnUntraced(function* (part) {
            const changesEnv = !part.inheritEnv || Object.keys(part.env).length > 0 || Object.keys(env).length > 0;
            const within = yield* Effect.provideService(target.prepare(part.cwd, changesEnv), InSandbox, inSandbox);
            return { part, within };
          }),
        );

        let input: Spawner.ChildProcessHandle["stdout"] | undefined;
        const handles = yield* Effect.forEach(
          prepared,
          Effect.fnUntraced(function* ({ part, within }) {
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
            if (part.from !== undefined) {
              input = handle[part.from];
            }
            return handle;
          }),
        );

        const first = handles[0];
        const last = Arr.lastNonEmpty(handles);
        return first === last
          ? last
          : Spawner.makeHandle({
              ...last,
              stdin: first.stdin,
              kill: (signal) => Effect.forEach(handles, (handle) => handle.kill(signal), { discard: true }),
            });
      });
      return { place, authorize, launch };
    });

    const commands: Commands = {
      spawner: Effect.fnUntraced(function* (options = {}) {
        const { launch } = yield* bind(options);
        return Spawner.make(
          Effect.fn("Commands.spawn")(function* (command) {
            const scope = yield* Scope.fork(yield* Effect.scope);
            return yield* launch(command).pipe(
              Scope.provide(scope),
              // A long-lived caller scope can spawn many programs in turn. Release each slot and wake lease at exit.
              Effect.tap((handle) =>
                Effect.exit(handle.exitCode).pipe(
                  Effect.flatMap((exit) => Scope.close(scope, exit)),
                  Effect.forkScoped,
                ),
              ),
              Effect.onError((cause) => Scope.close(scope, Exit.failCause(cause))),
              Effect.catchTag("ToolFailure", rejected),
            );
          }),
        );
      }),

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
        const [part] = stages;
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

  return forCall;
});
