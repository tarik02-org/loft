import type { Environment, EnvironmentId, EnvironmentUnavailable } from "@loft/domain/Environment";
import { Rejected } from "@loft/domain/error";
import { scriptDownload, shellWith } from "@loft/domain/ownTls";
import { printedText, runToEnd } from "@loft/plugin/server/EnvironmentProvider";
import { Environments } from "@loft/plugin/server/Environments";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";

import { ScriptFailed, variablesOf } from "../Server.ts";
import type { Folders } from "../Server.ts";
import MISSING from "./missing.sh" with { type: "text" };
import { Servers } from "./Servers.ts";

/** What the script gets may be large, and the network there slow. The word it has is good for as long. */
const RUNNING = Duration.minutes(10);
const LOOKING = Duration.seconds(30);
/** In lines, of what the script printed. */
const LAST = 12;

/** The services of a user are asked by a socket in there, and not every way in says where. */
const RUNTIME = 'export XDG_RUNTIME_DIR="${XDG_RUNTIME_DIR:-/run/user/$(id -u)}"';

/** Says who it is, if all of theirs ends once they are signed out. The program has asked for that not to be so. */
const ENDS = '[ "$(loginctl show-user "$(id -un)" --property=Linger --value 2> /dev/null)" = yes ] || id -un';

const unavailable = ({ message }: EnvironmentUnavailable) =>
  new Rejected({ reason: { _tag: "Unavailable" }, detail: message });

/** Makes a server of an environment that Loft reaches: what a person would do there, once a person has asked for it. */
export const makeOnEnvironments = Effect.fn("makeOnEnvironments")(function* () {
  const environments = yield* Environments;
  const servers = yield* Servers;

  /** Runs a script of a shell to its end, and has the last that it printed, without its errors. */
  const run = Effect.fnUntraced(function* (environment: Environment, script: string, timeout: Duration.Duration) {
    const printed = printedText({ most: 4000, from: "end" });
    const last = () => printed.whole().text.trim().split("\n").slice(-LAST).join("\n");
    const opened = environments.open(
      environment,
      { argv: ["sh", "-c", script] },
      { stdout: printed.take, stderr: () => undefined },
    );
    const exitCode = yield* runToEnd(opened, {
      timeout,
      late: (time) =>
        new ScriptFailed({ environment: environment.name, printed: `${last()}\nStopped after ${time}`.trim() }),
    }).pipe(Effect.catchTag("EnvironmentUnavailable", (error) => Effect.fail(unavailable(error))));
    return { exitCode, text: last() };
  });

  return {
    missing: Effect.fn("OnEnvironments.missing")(function* (id: EnvironmentId) {
      const environment = yield* environments.get(id);
      const { exitCode, text } = yield* run(environment, MISSING, LOOKING).pipe(
        Effect.catchTag("ScriptFailed", () =>
          Effect.fail(
            new Rejected({ reason: { _tag: "Unavailable" }, detail: `${environment.name} isn't responding` }),
          ),
        ),
      );
      // Where there is no such shell, it is another system.
      return exitCode === 0 ? text.split("\n").filter((line) => line !== "") : ["Linux"];
    }),
    add: Effect.fn("OnEnvironments.add")(function* (id: EnvironmentId, origin: string, folders: Folders) {
      const environment = yield* environments.get(id);
      const invitation = yield* servers.invite;
      // What went wrong is to come after all before it. And the script is not from a pipe, as in the command: nobody is
      // there to see that it did not come.
      const script = `exec 2>&1\n${RUNTIME}\nscript=$(${scriptDownload(origin, invitation)}) && ${shellWith(variablesOf(folders))} -c "$script"`;
      const { exitCode, text } = yield* run(environment, script, RUNNING);
      const providerId = yield* servers.calledBy(invitation);
      if (exitCode !== 0 || providerId === undefined) {
        return yield* new ScriptFailed({ environment: environment.name, printed: text });
      }
      const { text: user } = yield* run(environment, ENDS, LOOKING);
      return { providerId, endsWith: user === "" ? null : user };
    }),
  };
});
