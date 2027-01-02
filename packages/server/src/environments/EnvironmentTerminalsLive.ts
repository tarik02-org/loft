import { attachTerminal, closeTerminal, listTerminals, openTerminal, RemoteError } from "@earendil-works/pi-env";
import type { RemoteTerminal as PiTerminal } from "@earendil-works/pi-env";
import type * as Environment from "@loft/domain/Environment";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";

import { endingOf } from "./ending.ts";
import { canMark, makeEndFinder, withEndMark } from "./endMark.ts";
import { EnvironmentConnections } from "./EnvironmentConnections.ts";
import type { Opened } from "./EnvironmentConnections.ts";
import { EnvironmentShells } from "./EnvironmentShells.ts";
import { EnvironmentTerminals, FIRST_SIZE, TerminalGone } from "./EnvironmentTerminals.ts";
import type { RemoteTerminal, StartTerminal, TerminalEnd } from "./EnvironmentTerminals.ts";
import { unconnected } from "./failures.ts";
import { beginsIn } from "./paths.ts";

/** By which the daemon knows terminals of Loft. */
export const SCOPE = "loft";

const isGone = (error: unknown) =>
  error instanceof RemoteError && (error.code === "ENOENT" || error.code === "ECONNRESET");

/** Pi's terminal as ours: letting go of it leaves it running. */
const attached = Effect.fnUntraced(function* (
  environment: Environment.Environment,
  { tag, onOutput }: Pick<StartTerminal, "tag" | "onOutput">,
  isMarked: boolean,
  open: (onData: StartTerminal["onOutput"]) => Promise<PiTerminal>,
  known?: string,
) {
  const failed = (cause: unknown) =>
    isGone(cause) && known !== undefined ? new TerminalGone() : unconnected(environment)(cause);
  const ended = yield* Deferred.make<number>();
  const onData = isMarked
    ? makeEndFinder(tag, {
        output: onOutput,
        end: (exitCode) => {
          Deferred.doneUnsafe(ended, Effect.succeed(exitCode));
        },
      })
    : onOutput;
  const terminal = yield* Effect.acquireRelease(
    Effect.tryPromise({ try: () => open(onData), catch: failed }),
    (opened) =>
      Effect.sync(() => {
        opened.detach();
      }),
  );
  const keptId = known ?? terminal.kept;
  if (keptId === undefined) {
    return yield* Effect.die(new Error("A terminal was started that nothing can find again"));
  }
  // What it printed while nobody listened, and more than its environment keeps.
  const isCut = (terminal.attached?.skipped ?? 0) > 0;
  const remote: RemoteTerminal = {
    keptId,
    write: (data) =>
      Effect.sync(() => {
        terminal.write(data);
      }),
    resize: (cols, rows) =>
      Effect.sync(() => {
        terminal.resize(cols, rows);
      }),
    exited: endingOf<TerminalEnd, TerminalGone | Environment.EnvironmentUnavailable>(terminal.exited, [ended], {
      whole: (exitCode) => ({ exitCode, output: isCut ? "cut" : "whole" }),
      otherwise: (end) =>
        end._tag === "Exited"
          ? Effect.succeed({ exitCode: end.code, output: isMarked || isCut ? "cut" : "unknown" })
          : Effect.fail(isGone(end.cause) ? new TerminalGone() : unconnected(environment)(end.cause)),
    }),
  };
  return remote;
});

export const makeEnvironmentTerminals = Effect.fn("makeEnvironmentTerminals")(function* () {
  const connections = yield* EnvironmentConnections;
  const shells = yield* EnvironmentShells;

  const startOver = Effect.fnUntraced(function* (
    opened: Opened,
    environment: Environment.Environment,
    terminal: StartTerminal,
  ) {
    const { connection, os } = opened;
    const isMarked = terminal.command !== null && canMark(os);
    const run = yield* shells.start(environment, opened, terminal);
    const start = (onData: StartTerminal["onOutput"]) =>
      openTerminal(connection, {
        cwd: beginsIn(terminal.cwd ?? "~", opened),
        ...(run?.argv === undefined ? {} : { argv: isMarked ? withEndMark(terminal.tag, run.argv) : run.argv }),
        // Nobody turns the pages of an agent's command.
        env: {
          TERM: "xterm-256color",
          ...(terminal.command === null ? {} : { COLORTERM: "truecolor", PAGER: "cat", GIT_PAGER: "cat" }),
          ...Record.map(terminal.env, Redacted.value),
          ...run?.env,
        },
        ...FIRST_SIZE,
        keep: { scope: SCOPE, tag: terminal.tag },
        onData,
      });
    return yield* attached(environment, terminal, isMarked, start).pipe(
      Effect.catchTag("TerminalGone", (gone) => Effect.die(gone)),
    );
  });

  const start: EnvironmentTerminals["Service"]["start"] = Effect.fn("EnvironmentTerminals.start")(
    function* (environment, terminal) {
      const opened = yield* connections.opened(environment);
      const launch = startOver(opened, environment, terminal);
      if (terminal.once) {
        return yield* launch;
      }
      return yield* launch.pipe(
        Effect.catchTag("EnvironmentUnavailable", (error) =>
          Effect.flatMap(connections.renewed(environment, opened), (again) =>
            again === undefined ? Effect.fail(error) : startOver(again, environment, terminal),
          ),
        ),
      );
    },
  );

  const find: EnvironmentTerminals["Service"]["find"] = Effect.fn("EnvironmentTerminals.find")((environment, tag) =>
    Effect.map(
      connections.ask(environment, (connection) => listTerminals(connection, SCOPE)),
      (terminals) => terminals.find((terminal) => terminal.tag === tag)?.id,
    ),
  );

  const running: EnvironmentTerminals["Service"]["running"] = Effect.fn("EnvironmentTerminals.running")((environment) =>
    Effect.map(
      connections.ask(environment, (connection) => listTerminals(connection, SCOPE)),
      (terminals) =>
        new Map(
          terminals.flatMap(({ id, pid, cols, rows, exitCode }) =>
            exitCode === null ? [[id, { pid, cols, rows }]] : [],
          ),
        ),
    ),
  );

  const attach: EnvironmentTerminals["Service"]["attach"] = Effect.fn("EnvironmentTerminals.attach")(
    function* (environment, terminal) {
      const { keptId, from } = terminal;
      const { connection, os } = yield* connections.opened(environment);
      return yield* attached(
        environment,
        terminal,
        terminal.command !== null && canMark(os),
        (onData) => attachTerminal(connection, { scope: SCOPE, id: keptId, from, onData }),
        keptId,
      );
    },
  );

  const kill: EnvironmentTerminals["Service"]["kill"] = Effect.fn("EnvironmentTerminals.kill")((environment, keptId) =>
    connections.ask(environment, (connection) =>
      closeTerminal(connection, SCOPE, keptId).catch((error: unknown) => {
        if (!isGone(error)) {
          throw error;
        }
      }),
    ),
  );

  return EnvironmentTerminals.of({ start, find, running, attach, kill });
});

export const EnvironmentTerminalsLive = Layer.effect(EnvironmentTerminals, makeEnvironmentTerminals());
