import { asked, orDieAway } from "@loft/database/Store";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentTerminals, FIRST_SIZE } from "../environments/EnvironmentTerminals.ts";
import { isAtRest } from "./terminalFollowing.ts";
import type { TerminalFollowing } from "./terminalFollowing.ts";
import { TerminalStore } from "./TerminalStore.ts";

/** Prints how the terminal of a process is set. Linux may have no `ps`, and macOS has no `/proc`. */
const HOW_SET = `tty=$(readlink "/proc/$1/fd/1") || tty=/dev/$(ps -o tty= -p "$1" | tr -d ' ')
exec stty -a < "$tty"`;

/**
 * Prints whether a shell is alone in its session, all of which ends with its terminal: a program that it waits for is there
 * too, and one behind it or stopped, wherever that writes. macOS does not tell the session, but the terminal is the same.
 */
const IS_AT_REST = `shell=$1 found=
if read -r stat 2> /dev/null < "/proc/$shell/stat"; then
  set -- \${stat##*) }
  session=$4
  # Those of others may be hidden, such as what \`sudo\` runs, but not that the shell waits for one.
  [ "$3" = "$6" ] || found=hidden
  for one in /proc/[0-9]*; do
    read -r stat 2> /dev/null < "$one/stat" || continue
    set -- \${stat##*) }
    [ "$4" != "$session" ] || [ "$1" = Z ] || found="$found \${one#/proc/}"
  done
else
  tty=$(ps -o tty= -p "$shell") && found=$(ps -t $tty -o pid=)
fi
set -- $found
[ "$*" = "$shell" ] && echo rest || echo work`;

/**
 * Whether it takes lines and does not show them, which is how `sudo`, `ssh` and `git` ask for a password. A program that
 * reads each key by itself shows none either, whatever it is: an editor, a shell with a line of its own, or `ssh` with
 * all that runs on the other side.
 */
export const isHiding = (howSet: string): boolean => {
  const words = new Set(howSet.split(/[\s;:]+/));
  return words.has("-echo") && words.has("icanon");
};

/** How terminals are just now, as only their environments know. */
export const makeTerminalState = Effect.fn("makeTerminalState")(function* (
  following: Pick<TerminalFollowing, "reached" | "size">,
) {
  const store = yield* TerminalStore;
  const catalog = yield* Catalog;
  const terminals = yield* EnvironmentTerminals;
  const programs = yield* EnvironmentPrograms;

  /** Nothing of one that does not run there, or not yet, and of those of plugins, which no agent has. */
  const running = Effect.fnUntraced(function* (id: TerminalId) {
    const row = yield* orDieAway(asked(store.get(id)));
    if (row === undefined || row.keptId === null || row.environmentId === null) {
      return undefined;
    }
    const environment = yield* Effect.orDie(catalog.environment(row.environmentId));
    const found = (yield* terminals.running(environment)).get(row.keptId);
    return found === undefined ? undefined : { ...found, environment };
  });

  return {
    isAtWork: Effect.fn("Terminals.isAtWork")(function* (id: TerminalId) {
      const found = yield* running(id).pipe(
        // What does not live through the sleep of its environment is not worth waking that for.
        Effect.catchTag("EnvironmentUnavailable", (error) =>
          // On a server that is only turned off, it goes on.
          error.reason !== "TurnedOff" && isAtRest(error.reason) ? Effect.undefined : Effect.fail(error),
        ),
      );
      if (found === undefined) {
        return false;
      }
      const said = yield* programs
        .printedBy(found.environment, ["sh", "-c", IS_AT_REST, "sh", String(found.pid)])
        .pipe(Effect.catchTag("FileFailed", () => Effect.undefined));
      return said?.trim() !== "rest";
    }),
    size: Effect.fn("Terminals.size")(function* (id: TerminalId) {
      const given = following.size(id);
      if (given !== undefined) {
        return given;
      }
      // One out of reach has still printed what it has.
      const { cols, rows } = (yield* Effect.orElseSucceed(running(id), () => undefined)) ?? FIRST_SIZE;
      return { cols, rows };
    }),
    hidesInput: Effect.fn("Terminals.hidesInput")(function* (id: TerminalId) {
      yield* following.reached(id);
      const found = yield* running(id);
      if (found === undefined) {
        return false;
      }
      const howSet = yield* programs
        .printedBy(found.environment, ["sh", "-c", HOW_SET, "sh", String(found.pid)])
        .pipe(Effect.catchTag("FileFailed", () => Effect.undefined));
      return howSet !== undefined && isHiding(howSet);
    }),
  };
});
