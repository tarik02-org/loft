import { asked, orDieAway } from "@loft/database/Store";
import { BASH } from "@loft/domain/CommandShell";
import type * as Terminal from "@loft/domain/Terminal";
import { TerminalId } from "@loft/domain/Terminal";
import { factsOf } from "@loft/domain/ToolFacts";
import type { ToolFacts } from "@loft/domain/ToolFacts";
import { LONGEST_OUTPUT, CallSilences, toFailure, ToolFailure } from "@loft/engine/Tool";
import type { Question } from "@loft/engine/Tool";
import * as Excerpt from "@loft/utils/Excerpt";
import * as TerminalText from "@loft/utils/TerminalText";
import * as Clock from "effect/Clock";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Latch from "effect/Latch";
import * as Stream from "effect/Stream";
import * as SecureRandom from "effect/crypto/SecureRandom";

import { sameTarget } from "../environments/EnvironmentConnections.ts";
import { quoted } from "../environments/linkScript.ts";
import { wordsFor } from "../environments/shellStart.ts";
import { Machines } from "../machines/Machines.ts";
import { watchSilence } from "./commandSilence.ts";
import { isOverdue } from "./terminalFollowing.ts";
import type { TerminalFollowing } from "./terminalFollowing.ts";
import type { TerminalGiven } from "./terminalGiven.ts";
import type { TerminalHolds } from "./terminalHolds.ts";
import type { TerminalOutput } from "./terminalOutput.ts";
import { questionIn, withoutLogins } from "./terminalQuestions.ts";
import type { RunCommand, Terminals } from "./Terminals.ts";
import { TerminalStore } from "./TerminalStore.ts";

/** In characters, of what it had printed until then. */
const LONGEST_END = 2000;
/** For so long an environment may take to say how a terminal is set. Without an answer, long silences are still told of. */
const SAID_WITHIN = Duration.seconds(10);

/** Runs a command of an agent in a terminal of its own. It fails, in words for the agent, where there is no exit code. */
export const makeCommandRun = Effect.fn("makeCommandRun")(function* (
  output: TerminalOutput,
  givens: TerminalGiven,
  holds: TerminalHolds,
  following: TerminalFollowing,
  driven: ReadonlySet<TerminalId>,
  hidesInput: Terminals["Service"]["hidesInput"],
) {
  const store = yield* TerminalStore;
  const machines = yield* Machines;
  const random = yield* SecureRandom.SecureRandom;

  return Effect.fn("Terminals.run")(function* (options: RunCommand) {
    const { thread, callId, environment, command, shell, within, isStand = false } = options;
    const run = within === undefined ? command : [...within, ...wordsFor(shell ?? BASH, command)].map(quoted).join(" ");
    // Known before the row is, which what it was given is bound to.
    const fresh = TerminalId.make(yield* random.uuidV4());
    const isNew = yield* holds.add({
      id: fresh,
      environmentId: environment.id,
      projectId: thread.projectId,
      threadId: thread.id,
      callId,
      title: command,
      operation:
        options.operation === undefined
          ? null
          : {
              detail: options.operation,
              target: environment.target,
              deadline:
                options.timeoutSeconds === undefined
                  ? null
                  : (yield* Clock.currentTimeMillis) + options.timeoutSeconds * 1000,
            },
      // Kept as it runs: it may be started only after a restart.
      command: run,
      // Bash starts what stands before it.
      shell: within === undefined ? (shell ?? null) : null,
      // Without anything to read, or a command that asks, or was given no file by mistake, waits for good. It keeps its
      // terminal for all else: `sudo` and `ssh` ask for a password at `/dev/tty`.
      readsInput: options.isInteractive,
      cwd: options.cwd ?? null,
      sealed: yield* givens.seal(fresh, options.given),
      isLog: false,
    });
    const terminal = yield* store
      .ofCall(thread.id, callId)
      .pipe(asked, orDieAway, Effect.flatMap(Effect.fromNullishOr), Effect.orDie);
    if (
      terminal.operation?.detail !== options.operation ||
      (terminal.operation !== null &&
        (terminal.environmentId !== environment.id || !sameTarget(terminal.operation.target, environment.target)))
    ) {
      return yield* new ToolFailure({ message: "This call already has a different command or environment." });
    }
    const { id } = terminal;
    const plain = TerminalText.make(withoutLogins);
    let text = "";
    const unfinished = () => withoutLogins(plain.unfinished());
    const add = (more: string) => {
      text = options.operation === undefined ? text + more : Excerpt.end(text + more, LONGEST_OUTPUT);
      options.output(more, unfinished, plain.colors);
    };
    const failure = (reason: string, facts: ToolFacts = {}, reader = plain, printed = text) =>
      new ToolFailure({
        message: `${printed.trimEnd()}\n\n${reason}`.trim(),
        ...facts,
        ...reader.colors(printed.length - printed.trimStart().length),
      });
    /** Where nobody waits for its end: what it printed last may be stored and not have come here yet. */
    const cutOff = Effect.fnUntraced(function* (reason: string, facts?: ToolFacts) {
      const snapshot = TerminalText.make(withoutLogins);
      return yield* failure(reason, facts, snapshot, yield* output.text(id, snapshot));
    });
    const wentToSleep = Effect.andThen(
      isStand ? Effect.never : machines.slept(environment),
      cutOff(`${environment.name} was put to sleep while this ran`),
    );
    const news = yield* Latch.make();
    /** When it printed last since it is followed here. */
    let heardAt: number | undefined;
    const asks: Effect.Effect<Question | undefined> = Effect.suspend(() => {
      const line = plain.unfinished();
      const known = questionIn(line);
      // Who hides what is typed says before what it wants.
      return known !== undefined || line.trim() === ""
        ? Effect.succeed(known)
        : hidesInput(id).pipe(
            Effect.catchTag("EnvironmentUnavailable", () => Effect.succeed(false)),
            Effect.timeoutOrElse({ duration: SAID_WITHIN, orElse: () => Effect.succeed(false) }),
            Effect.map((isHidden) => (isHidden ? {} : undefined)),
          );
    });
    const tellSilence = Effect.gen(function* () {
      const silences = yield* CallSilences;
      return yield* watchSilence({
        isNew,
        reached: following.reached(id),
        news,
        printedAt: Effect.suspend(() =>
          heardAt === undefined ? orDieAway(asked(store.printedAt(id))) : Effect.succeed(heardAt),
        ),
        asks,
        silent: (since, question) =>
          Effect.suspend(() =>
            silences({
              callId,
              command,
              since,
              printed: Excerpt.end(`${text}${unfinished()}`.trimEnd(), LONGEST_END),
              // An agent that types sees to all but what it is asked for in secret.
              isInteractive: question !== undefined || (options.isInteractive && !driven.has(id)),
              ...(question === undefined ? {} : { question }),
            })(news.await),
          ),
      });
    });
    const ended = Effect.gen(function* () {
      const started = terminal.state === "running" ? yield* following.start(id) : undefined;
      if (isNew && started !== undefined && terminal.operation === null) {
        yield* Deferred.await(started);
      }
      // A stop can reach the database even while the daemon hasn't answered the first launch.
      const launchFailure =
        isNew && started !== undefined && terminal.operation !== null
          ? Effect.andThen(Deferred.await(started), Effect.never)
          : Effect.never;
      let end: Terminal.TerminalEnded | undefined;
      let isCaughtUp = false;
      const seen = output.watch(id).pipe(
        Stream.tap((event) =>
          isStand && isCaughtUp && event._tag === "Output" ? machines.touch(environment) : Effect.void,
        ),
        Stream.runForEach((event) =>
          Effect.map(Clock.currentTimeMillis, (now) => {
            if (event._tag === "Output") {
              add(plain.push(event.bytes));
              heardAt = isCaughtUp ? now : undefined;
              news.openUnsafe();
            } else if (event._tag === "Ended") {
              end = event;
            } else {
              isCaughtUp = true;
            }
          }),
        ),
      );
      yield* terminal.state === "running" ? Effect.raceAllFirst([seen, wentToSleep, tellSilence, launchFailure]) : seen;
      add(plain.end());
      return end;
    });
    /** Answers whether it was ended. In an environment that does not answer it may run on. */
    const stop = following.kill(id).pipe(
      Effect.map((stopped) => stopped !== false),
      Effect.catchTag("EnvironmentUnavailable", () => Effect.succeed(false)),
      Effect.tap(() => (terminal.operation === null ? output.end(id, "exited", null) : Effect.void)),
    );

    const killedAfter = `Killed after ${options.timeoutSeconds ?? 0} seconds`;
    const inTime = Effect.gen(function* () {
      if (terminal.state !== "running" || options.timeoutSeconds === undefined) {
        return yield* ended;
      }
      const deadline = terminal.operation?.deadline ?? null;
      const duration =
        deadline === null
          ? Duration.seconds(options.timeoutSeconds)
          : Duration.millis(Math.max(0, deadline - (yield* Clock.currentTimeMillis)));
      return yield* ended.pipe(
        Effect.timeoutOrElse({
          duration,
          orElse: () =>
            Effect.flatMap(stop, (isEnded) =>
              cutOff(
                isEnded
                  ? killedAfter
                  : terminal.operation !== null
                    ? `Timed out after ${options.timeoutSeconds ?? 0} seconds. The command may have run or still be running.`
                    : `Not over after ${options.timeoutSeconds ?? 0} seconds, and ${environment.name} does not answer: it may still run there`,
              ),
            ),
        }),
      );
    });
    // Bash starts its timer after wake. A kept plugin operation has an absolute deadline.
    const begin = Effect.gen(function* () {
      if (terminal.state !== "running") {
        return;
      }
      if (!isStand) {
        return yield* machines.use(environment);
      }
      if (isNew) {
        yield* Effect.scoped(machines.use(environment));
      }
      yield* machines.watch(environment, thread.projectId);
    });
    const end = yield* Effect.andThen(begin, inTime).pipe(
      Effect.scoped,
      Effect.onInterrupt(() => (options.resumes() ? Effect.void : stop)),
      Effect.catchTags({
        EnvironmentUnavailable: (error) =>
          Effect.andThen(following.abandon(id), cutOff(error.message, factsOf(toFailure(error)))),
        NotFound: () => Effect.fail(failure("The terminal was removed")),
      }),
    );
    if (end?.state !== "exited" || end.exitCode === null) {
      return yield* failure(
        end?.state === "exited"
          ? (yield* isOverdue(terminal))
            ? killedAfter
            : "The command was killed"
          : terminal.operation === null
            ? `${environment.name} lost the command, as after a reboot; it may have partially run`
            : `${environment.name} lost the command; it may have partially run or still be running`,
      );
    }
    return { output: text, exitCode: end.exitCode, ...plain.colors() };
  });
});
