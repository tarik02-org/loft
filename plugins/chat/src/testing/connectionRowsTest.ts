import { holdingBy } from "@loft/database/holding";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";

import type { ConnectionRows } from "../contract/connectionRows.ts";

/** A row of a connection, with the server that has it. */
export interface HeldRow {
  readonly isHeard: boolean;
  readonly problem: string | null;
  readonly needsPerson: boolean;
  readonly holder: string | null;
  readonly heldUntil: number;
}
/** As it is written: not heard so far, and of nobody. */
export const NOT_HELD: HeldRow = { isHeard: false, problem: null, needsPerson: false, holder: null, heldUntil: 0 };

const HELD_FOR = 30_000;

/** `ConnectionRows` in memory, for one server. The rows are those of all servers. */
export const connectionRowsTest = <Row extends HeldRow>(rows: Map<string, Row>) => {
  const me = crypto.randomUUID();
  const change = (id: string, to: (row: Row, now: number) => Partial<HeldRow> | undefined) =>
    Effect.map(Clock.currentTimeMillis, (now) => {
      const row = rows.get(id);
      const changed = row === undefined ? undefined : to(row, now);
      if (row === undefined || changed === undefined) {
        return false;
      }
      rows.set(id, { ...row, ...changed });
      return true;
    });
  return {
    heard: (id) => Effect.asVoid(change(id, () => ({ isHeard: true, problem: null, needsPerson: false }))),
    notHeard: (id, { problem, needsPerson }) =>
      Effect.asVoid(change(id, () => ({ isHeard: false, problem, needsPerson }))),
    remove: (id) =>
      Effect.sync(() => {
        rows.delete(id);
      }),
    whileHolding: holdingBy({
      take: (id) =>
        change(id, ({ holder, heldUntil }, now) =>
          holder === me || holder === null || heldUntil < now ? { holder: me, heldUntil: now + HELD_FOR } : undefined,
        ),
      leave: (id) =>
        change(id, ({ holder }) => (holder === me ? { holder: null, heldUntil: 0, isHeard: false } : undefined)),
    }).whileHolding,
  } satisfies ConnectionRows;
};
