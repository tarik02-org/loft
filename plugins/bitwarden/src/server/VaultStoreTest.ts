import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { LASTING } from "../Vault.ts";
import type { Lasting, Vault, VaultId } from "../Vault.ts";
import { VaultStore } from "./VaultStore.ts";
import type { StoredLogin } from "./VaultStore.ts";

interface Row {
  readonly vault: Omit<Vault, "isOpen" | "logins" | "until">;
  readonly session: Uint8Array | undefined;
  readonly until: number | null;
  readonly logins: ReadonlyArray<StoredLogin>;
}

const untilOf = (lasting: Lasting) =>
  Effect.map(Clock.currentTimeMillis, (now) => {
    const { hours } = LASTING[lasting];
    return hours === null ? null : now + hours * 3_600_000;
  });

/** `VaultStore` in memory. It takes nothing back: of a transaction that fails, what it was given stays. */
export const vaultStoreTest = Layer.sync(VaultStore, () => {
  let rows: ReadonlyMap<VaultId, Row> = new Map();
  const rowOf = (id: VaultId) => rows.get(id);
  const put = (id: VaultId, change: (row: Row) => Row) => {
    const row = rowOf(id);
    rows = row === undefined ? rows : new Map([...rows, [id, change(row)]]);
  };
  const isOpen = ({ session, until }: Row, now: number) => session !== undefined && (until === null || until > now);

  return VaultStore.of({
    list: Effect.map(Clock.currentTimeMillis, (now) =>
      [...rows.values()].map((row): Vault => {
        const isIt = isOpen(row, now);
        return Object.assign({}, row.vault, {
          isOpen: isIt,
          until: isIt ? row.until : null,
          logins: row.logins.length,
        });
      }),
    ),
    sessionOf: (id) =>
      Effect.map(Clock.currentTimeMillis, (now) => {
        const row = rowOf(id);
        return row !== undefined && isOpen(row, now) ? row.session : undefined;
      }),
    add: Effect.fnUntraced(function* ({ session, ...vault }) {
      if ([...rows.values()].some((row) => row.vault.name === vault.name)) {
        return yield* Effect.die(new Error("This name is taken"));
      }
      const until = yield* untilOf(vault.lasting);
      const chosen = { part: null, isChosen: false, mayWrite: false, problem: null };
      rows = new Map([...rows, [vault.id, { vault: { ...vault, ...chosen }, session, until, logins: [] }]]);
      return undefined;
    }),
    change: ({ id, ...wanted }) =>
      Effect.sync(() => {
        put(id, (row) => ({ ...row, vault: { ...row.vault, ...wanted, isChosen: true } }));
      }),
    unlock: (id, session, lasting) =>
      Effect.map(untilOf(lasting), (until) => {
        put(id, (row) => ({ ...row, session, until, vault: { ...row.vault, lasting } }));
      }),
    lock: (id) =>
      Effect.sync(() => {
        put(id, (row) => ({ ...row, session: undefined, until: null }));
      }),
    lockOver: Effect.map(Clock.currentTimeMillis, (now) => {
      const over = [...rows].flatMap(([id, row]) => (row.session !== undefined && !isOpen(row, now) ? [id] : []));
      for (const id of over) {
        put(id, (row) => ({ ...row, session: undefined, until: null }));
      }
      return over;
    }),
    remove: (id) =>
      Effect.sync(() => {
        const isThere = rows.has(id);
        rows = new Map([...rows].filter(([one]) => one !== id));
        return isThere;
      }),
    holdsPart: (id, part) =>
      Effect.sync(() => {
        const row = rowOf(id);
        return row !== undefined && row.vault.part?.kind === part?.kind && row.vault.part?.id === part?.id;
      }),
    noteProblem: (id, problem) =>
      Effect.sync(() => {
        put(id, (row) => ({ ...row, vault: { ...row.vault, problem } }));
      }),
    loginsOf: (id) =>
      Effect.sync(() => (rowOf(id)?.logins ?? []).toSorted((one, other) => (one.name < other.name ? -1 : 1))),
    putLogin: Effect.fnUntraced(function* (id, login) {
      const row = rowOf(id);
      const before = row?.logins.find(({ itemId }) => itemId === login.itemId);
      const others = (row?.logins ?? []).filter((one) => one !== before);
      if (row === undefined || (before === undefined && others.some(({ name }) => name === login.name))) {
        return yield* Effect.die(new Error("There is no such vault, or the name is taken"));
      }
      put(id, () => ({ ...row, logins: [...others, { ...login, name: before?.name ?? login.name }] }));
      return undefined;
    }),
    keepLogins: (id, itemIds) =>
      Effect.sync(() => {
        put(id, (row) => ({ ...row, logins: row.logins.filter(({ itemId }) => itemIds.includes(itemId)) }));
      }),
  });
});
