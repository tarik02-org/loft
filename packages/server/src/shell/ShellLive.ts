import type * as Project from "@loft/domain/Project";
import { HOME } from "@loft/domain/WorkspaceFile";
import type { FileProblem } from "@loft/domain/WorkspaceFile";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Pool from "effect/Pool";
import * as Queue from "effect/Queue";
import * as Record from "effect/Record";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import type { WorkerError } from "effect/workers/WorkerError";

import { WorkspaceFiles } from "../files/WorkspaceFiles.ts";
import { failed, openThread, threads } from "./NodeThreads.ts";
import { FromShell } from "./protocol.ts";
import type { AnswerTo, FileRequest, ToShell } from "./protocol.ts";
import { Shell, ShellFailed } from "./Shell.ts";
import type { ShellCommand } from "./Shell.ts";

const AT_ONCE = 6;

const decode = Schema.decodeUnknownEffect(FromShell);
const toShellFailed = ({ reason }: WorkerError) => new ShellFailed({ message: reason.message });

/** A worker that waits for its script. */
const openWorker = Effect.gen(function* () {
  const worker = yield* threads.spawn<unknown, ToShell>(0);
  const heard = yield* Queue.unbounded<FromShell, ShellFailed>();
  yield* worker
    .run((message) =>
      decode(message).pipe(
        Effect.catchTag("SchemaError", () => failed("The shell broke")),
        Effect.flatMap((said) => Queue.offer(heard, said)),
      ),
    )
    .pipe(
      Effect.catchTag("WorkerError", (error) => Queue.fail(heard, toShellFailed(error))),
      Effect.forkScoped,
    );
  return { heard, tell: (message: ToShell) => Effect.catchTag(worker.send(message), "WorkerError", toShellFailed) };
}).pipe(Effect.catchTag("WorkerError", toShellFailed), Effect.provide(openThread));

export const makeShell = Effect.fn("makeShell")(function* () {
  const files = yield* WorkspaceFiles;
  // One is ready before it is asked for, as starting one takes longer than most scripts.
  const workers = yield* Pool.makeWithTTL({
    acquire: openWorker,
    min: 1,
    max: AT_ONCE,
    timeToLive: Duration.minutes(1),
  });

  type Performed<Tag extends FileRequest["_tag"]> = Effect.Effect<AnswerTo<{ readonly _tag: Tag }>, FileProblem>;
  const perform = (id: Project.ProjectId, request: FileRequest) => {
    switch (request._tag) {
      case "Stat":
        return files.stat(id, request.path, request) satisfies Performed<"Stat">;
      case "List":
        return files.list(id, request.path) satisfies Performed<"List">;
      case "Read":
        return files.read(id, request.path) satisfies Performed<"Read">;
      case "Write":
        return files.write(id, request.path, request.bytes, request) satisfies Performed<"Write">;
      case "MakeFolder":
        return files.makeFolder(id, request.path, request) satisfies Performed<"MakeFolder">;
      case "Remove":
        return files.remove(id, request.path, request) satisfies Performed<"Remove">;
      case "Move":
        return files.move(id, request.from, request.to) satisfies Performed<"Move">;
      case "Link":
        return files.link(id, request.target, request.path) satisfies Performed<"Link">;
      case "Change":
        return files.change(id, request.path, request) satisfies Performed<"Change">;
    }
  };

  const run = Effect.fn("Shell.run")(
    function* ({ projectId, command, env, cwd = HOME }: ShellCommand) {
      const shell = yield* Pool.get(workers);
      // Whatever the script did to its worker, the next script gets another.
      yield* Effect.addFinalizer(() => Pool.invalidate(workers, shell));
      yield* shell.tell({ _tag: "Run", command, cwd, home: HOME, env: Record.map(env, Redacted.value) });
      const step = Effect.gen(function* () {
        const message = yield* Queue.take(shell.heard);
        if (message._tag === "Ended") {
          return message;
        }
        const { id, request } = message;
        yield* shell.tell(
          yield* Effect.match(perform(projectId, request), {
            onSuccess: (value): ToShell => ({ _tag: "Answer", id, value }),
            onFailure: ({ message: reason, code }): ToShell => ({ _tag: "Refuse", id, message: reason, code }),
          }),
        );
        return undefined;
      });
      return yield* Effect.repeat(step, { until: (message) => message !== undefined });
    },
    Effect.scoped,
    (effect, { timeout }) =>
      Effect.timeoutOrElse(effect, {
        duration: timeout,
        orElse: () => Effect.fail(new ShellFailed({ message: `Killed after ${Duration.toSeconds(timeout)} seconds` })),
      }),
  );

  return Shell.of({ run });
});

export const ShellLive = Layer.effect(Shell, makeShell());
