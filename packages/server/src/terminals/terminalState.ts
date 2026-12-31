import { asked, orDieAway } from "@loft/database/Store";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";

import { Catalog } from "../catalog/Catalog.ts";
import { EnvironmentPrograms } from "../environments/EnvironmentPrograms.ts";
import { EnvironmentTerminals, FIRST_SIZE } from "../environments/EnvironmentTerminals.ts";
import type { TerminalFollowing } from "./terminalFollowing.ts";
import { TerminalStore } from "./TerminalStore.ts";

/** Prints how the terminal of a process is set. Linux may have no `ps`, and macOS has no `/proc`. */
const HOW_SET = `tty=$(readlink "/proc/$1/fd/1") || tty=/dev/$(ps -o tty= -p "$1" | tr -d ' ')
exec stty -a < "$tty"`;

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
