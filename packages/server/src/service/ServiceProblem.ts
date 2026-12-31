import * as Effect from "effect/Effect";
import * as ChildProcessUtils from "@loft/utils/ChildProcessUtils";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type * as ChildProcess from "effect/process/ChildProcess";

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
    function* (process: ChildProcessUtils.Spawn) {
      const running = yield* process;
      const output = yield* Stream.mkString(Stream.decodeText(running.all));
      const code = yield* running.exitCode;
      if (code !== 0) {
        const label = command === undefined ? name : [name, ...command.args].map(String).join(" ");
        return yield* new ServiceProblem({
          words: `${ChildProcessUtils.broken(label, code).message}: ${output.trim()}`,
        });
      }
      return output;
    },
    Effect.scoped,
    Effect.catchTag("PlatformError", ({ message }) => new ServiceProblem({ words: message })),
  );
