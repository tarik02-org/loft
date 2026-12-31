import { isConnectionLost } from "@earendil-works/pi-env";
import type * as Environment from "@loft/domain/Environment";
import * as ErrorText from "@loft/utils/ErrorText";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import type { Opened } from "./EnvironmentConnections.ts";
import { FileFailed } from "./EnvironmentFiles.ts";
import type { Printed } from "./EnvironmentPrograms.ts";
import { unconnected } from "./failures.ts";
import type { makeRunningPrograms } from "./runningPrograms.ts";

// Windows has no Bash but that of WSL, which is another system: Git for Windows brings one, and puts only `git` into
// `PATH`.

const USUAL = "C:/Program Files/Git";
/** Where Git says that its shell is, below the folder that it is installed in. */
const SHELL = /[\\/]usr[\\/]bin[\\/]sh\.exe$/i;

/** The one in `bin` gives the one in `usr/bin` the programs that belong to it. */
const bashIn = (folder: string) => `${folder}/bin/bash.exe`;

export const isThere = (environment: Environment.Environment, { connection }: Opened, path: string) =>
  Effect.tryPromise({
    try: () => connection.request("lstat", { path }),
    catch: (error) =>
      isConnectionLost(error) ? unconnected(environment)(error) : new FileFailed({ message: ErrorText.of(error) }),
  }).pipe(
    Effect.as(true),
    Effect.catchTag("FileFailed", () => Effect.succeed(false)),
  );

/** Asks again where nothing came: on a busy machine with Windows, what a program printed may be lost (`endMark.ts`). */
export const untilSaid = <E, R>(printed: Effect.Effect<Printed, E, R>) =>
  Effect.repeat(printed, { times: 2, until: ({ text }) => text !== "" });

/** Where it is; nothing if Git is not installed. */
export const findGitBash = Effect.fnUntraced(function* (
  { print }: Pick<Effect.Success<ReturnType<typeof makeRunningPrograms>>, "print">,
  environment: Environment.Environment,
  opened: Opened,
) {
  if (yield* isThere(environment, opened, bashIn(USUAL))) {
    return bashIn(USUAL);
  }
  const folder = yield* untilSaid(
    print(opened, environment, ["git", "var", "GIT_SHELL_PATH"], {
      cwd: "~",
      timeout: Duration.seconds(10),
      maxSize: 1000,
    }),
  ).pipe(
    Effect.map(({ text }) => (SHELL.test(text.trim()) ? text.trim().replace(SHELL, "") : undefined)),
    Effect.catchTag("FileFailed", () => Effect.undefined),
  );
  return folder !== undefined && (yield* isThere(environment, opened, bashIn(folder))) ? bashIn(folder) : undefined;
});
