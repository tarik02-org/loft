import type { ZoneId } from "@loft/domain/Zone";
import { connectionRowsTest, NOT_HELD } from "@loft/plugin-chat/testing/connectionRowsTest";
import type { HeldRow } from "@loft/plugin-chat/testing/connectionRowsTest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BotStore } from "./BotStore.ts";
import type { StoredBot, WrittenBot } from "./BotStore.ts";

export interface BotRow extends Omit<WrittenBot, "version">, HeldRow {
  readonly version: number;
}
/** The table, which all servers have, in the order in which its rows came, and what else the database has. */
export interface BotTables {
  readonly bots: Map<string, BotRow>;
  readonly zones: ReadonlySet<ZoneId>;
}

const storedOf = ({ holder: _holder, heldUntil, isHeard, ...row }: BotRow, now: number): StoredBot => ({
  ...row,
  isHeard: isHeard && heldUntil > now,
});

/** `BotStore` in memory, as one server has it. */
export const botStoreTest = ({ bots, zones }: BotTables) =>
  Layer.sync(BotStore, () => ({
    ...connectionRowsTest(bots),
    list: Effect.map(Clock.currentTimeMillis, (now) => [...bots.values()].map((row) => storedOf(row, now))),
    write: ({ version, ...written }) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const { id, accountId, zoneId } = written;
        const before = bots.get(id);
        const isTaken = [...bots.values()].some((one) => one.id !== id && one.accountId === accountId);
        if (isTaken || !zones.has(zoneId) || (version !== null && before?.version !== version)) {
          return undefined;
        }
        const row = {
          ...NOT_HELD,
          ...before,
          ...written,
          accountId: before?.accountId ?? accountId,
          version: (before?.version ?? 0) + 1,
          problem: null,
          needsPerson: false,
        };
        bots.set(id, row);
        return storedOf(row, now);
      }),
    setAccount: (id, { username, hearsMentions }) =>
      Effect.sync(() => {
        const row = bots.get(id);
        if (row !== undefined) {
          bots.set(id, { ...row, username, hearsMentions });
        }
      }),
  }));
