import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type * as ChildProcess from "effect/process/ChildProcess";
import type { ChildProcessSpawner } from "effect/process/ChildProcessSpawner";
import * as CommandLine from "effect/process/CommandLine";
import * as Schema from "effect/Schema";

/** Why Loft could not be installed, started or asked, in words for the person. */
export class ServiceProblem extends Schema.TaggedError<ServiceProblem>()("ServiceProblem", {
  /** The first line says what is wrong. */
  words: Schema.String,
  /** What to do about it at a terminal. */
  command: Schema.optionalKey(Schema.String),
}) {
  override get message(): string {
    return this.words;
  }
}

/** Keep the manager's own explanation if it refused the request. */
export const checked = (name: string, command?: ChildProcess.StandardCommand) =>
  Effect.fnUntraced(
    function* (process: ReturnType<ChildProcessSpawner["Service"]["spawn"]>) {
      const running = yield* process;
      const output = yield* Stream.mkString(Stream.decodeText(running.all));
      const code = yield* running.exitCode;
      if (code !== 0) {
        const label = command === undefined ? name : CommandLine.display([name, ...command.args]);
        return yield* new ServiceProblem({ words: `${label} ended with ${code}: ${output.trim()}` });
      }
      return output;
    },
    Effect.scoped,
    Effect.catchTag("PlatformError", ({ message }) => new ServiceProblem({ words: message })),
  );
