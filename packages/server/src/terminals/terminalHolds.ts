import { asked, orDieAway } from "@loft/database/Store";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";

import type { Chunk } from "../secrets/mask.ts";
import { Changes } from "../changes/Changes.ts";
import { TerminalStore } from "./TerminalStore.ts";
import type { AddTerminal } from "./TerminalStore.ts";

/** Which server follows a terminal. It is one at a time, or what the terminal prints would be stored twice. */
export const makeTerminalHolds = Effect.fn("makeTerminalHolds")(function* () {
  const store = yield* TerminalStore;
  const { server, signal } = yield* Changes;
  const here = new Set<TerminalId>();

  const giveBack = Effect.fnUntraced(function* (id: TerminalId, isRunning: boolean) {
    here.delete(id);
    yield* asked(store.letGo(id, server));
    if (isRunning) {
      yield* signal({ kind: "terminalFree", id });
    }
  });

  return {
    server,
    isHere: (id: TerminalId) => here.has(id),
    /** Adds a terminal that nobody but this server follows from the start. Answers whether it was added. */
    add: Effect.fnUntraced(function* (terminal: AddTerminal) {
      const isAdded = yield* asked(store.add(terminal, server));
      if (isAdded) {
        here.add(terminal.id);
      }
      return isAdded;
    }, orDieAway),
    /** Has one that ended run again, followed by nobody but this server from the start. */
    reopen: (id: TerminalId) => orDieAway(asked(store.reopen(id, server))),
    /** Answers whether this server has it, which then lasts until the scope closes. */
    take: (id: TerminalId) =>
      Effect.acquireRelease(
        orDieAway(asked(store.hold(id, server))).pipe(
          Effect.tap((isOurs) =>
            Effect.sync(() => {
              if (isOurs) {
                here.add(id);
              }
            }),
          ),
        ),
        (isOurs, exit) =>
          isOurs
            ? // Away from the database it cannot be given back, and expires.
              Effect.ignore(giveBack(id, Exit.isFailure(exit)), {
                log: "Debug",
                message: "The hold of a terminal was not given back",
              })
            : Effect.void,
      ),
    /** Gives one back that was added, and that nobody has taken since. */
    drop: (id: TerminalId) =>
      Effect.suspend(() =>
        here.has(id)
          ? Effect.ignore(giveBack(id, false), { log: "Debug", message: "The hold of a terminal was not given back" })
          : Effect.void,
      ),
    /** Asks the database, after a time in which another server may have taken it. */
    isStillHere: Effect.fnUntraced(function* (id: TerminalId) {
      const isOurs = (yield* asked(store.renew(server, id))).length > 0;
      if (!isOurs) {
        here.delete(id);
      }
      return isOurs;
    }, orDieAway),
    keep: (id: TerminalId, chunk: Chunk, most: number) => asked(store.append(id, chunk, most, server)),
    /** To be called again and again. Answers with those that this server has lost, as after a long outage. */
    renew: Effect.gen(function* () {
      const before = [...here];
      if (before.length === 0) {
        return [];
      }
      const kept = new Set(yield* asked(store.renew(server)));
      const lost = before.filter((id) => !kept.has(id));
      lost.forEach((id) => here.delete(id));
      return lost;
    }),
  };
});
export type TerminalHolds = Effect.Success<ReturnType<typeof makeTerminalHolds>>;
