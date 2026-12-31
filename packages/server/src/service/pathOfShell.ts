import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";

/** What a shell says of itself as it starts stands around it. */
const SAID = /<PATH>(?<path>.+)<\/PATH>/;

/**
 * Where the person's own shell looks for programs, so that agents find what the person does. A service does not know it,
 * nor does an app that was not started from a shell.
 */
export const pathOfShell = Effect.gen(function* () {
  const own = yield* Config.String("PATH").pipe(Config.withDefault(""));
  const shell = yield* Config.option(Config.String("SHELL"));
  if (Option.isNone(shell)) {
    return own;
  }
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner;
  const asking = ChildProcess.make(shell.value, ["-ilc", "printf '\\n<PATH>%s</PATH>\\n' \"$PATH\""], {
    stdin: "ignore",
    stderr: "ignore",
  });
  const said = yield* spawner.spawn(asking).pipe(
    Effect.flatMap(({ stdout }) => Stream.mkString(Stream.decodeText(stdout))),
    Effect.scoped,
    Effect.timeout("5 seconds"),
    Effect.option,
  );
  return SAID.exec(Option.getOrElse(said, () => ""))?.groups?.["path"] ?? own;
});
