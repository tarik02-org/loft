import type { CredentialRef } from "@loft/domain/Credential";
import { NotFound } from "@loft/domain/error";
import type { ZoneId } from "@loft/domain/Zone";
import { namedIn, NO_ZONE, onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CredentialStore, PREVIOUS_LASTS } from "./CredentialStore.ts";
import type { AddedCredential, ChangedLogin, ListedCredential } from "./CredentialStore.ts";

const TURN = 60_000;

interface Login extends ChangedLogin {
  readonly previous?: { readonly sealed: Uint8Array; readonly at: number };
}
interface Row extends AddedCredential {
  readonly createdAt: number;
  readonly changedAt: number | null;
  readonly notRenewed: string | null;
  readonly renewal?: { readonly id: string; readonly until: number } | undefined;
  readonly login?: Login;
}

const isKept = ({ previous }: Login, now: number) =>
  previous !== undefined && previous.at > now - Duration.toMillis(PREVIOUS_LASTS);

const listed = (row: Row, now: number): ListedCredential => {
  const {
    ref,
    kind,
    description,
    zones,
    createdAt,
    changedAt,
    notRenewed,
    madeAs,
    threadId,
    projectId = null,
    login = {},
  } = row;
  return {
    ref,
    kind,
    description,
    zones,
    createdAt,
    changedAt,
    notRenewed,
    madeAs,
    threadId,
    projectId,
    sites: login.sites ?? [],
    hasCode: (login.code ?? null) !== null,
    previousAt: isKept(login, now) ? (login.previous?.at ?? null) : null,
    passkeyAt: login.passkey?.createdAt ?? null,
  };
};

const zonesAmong = (known: ReadonlySet<ZoneId>) => (zones: Zones) =>
  Effect.map(
    Effect.forEach(new Set(namedIn(zones)), (id) =>
      known.has(id) ? Effect.succeed(id) : Effect.fail(new NotFound({ entity: "Zone", id })),
    ),
    (ids): Zones => (zones._tag === "All" ? { _tag: "All", except: ids.toSorted() } : onlyIn(...ids.toSorted())),
  );

/**
 * `CredentialStore` in memory, where there are these zones. It takes nothing back: of a transaction that fails, what it
 * was given stays.
 */
export const credentialStoreTest = (known: ReadonlySet<ZoneId>) =>
  Layer.sync(CredentialStore, () => {
    let rows: ReadonlyMap<CredentialRef, Row> = new Map();
    const zonesThere = zonesAmong(known);
    const put = (ref: CredentialRef, change: (row: Row) => Row) => {
      const row = rows.get(ref);
      rows = row === undefined ? rows : new Map([...rows, [ref, change(row)]]);
    };
    const get = (ref: CredentialRef) =>
      Effect.sync(() => {
        const row = rows.get(ref);
        return row && { kind: row.kind, sealed: row.sealed };
      });
    return CredentialStore.of({
      list: Effect.map(Clock.currentTimeMillis, (now) =>
        [...rows.values()].map((row) => listed(row, now)).toSorted((one, other) => (one.ref < other.ref ? -1 : 1)),
      ),
      get,
      held: get,
      add: Effect.fnUntraced(function* (added) {
        if (rows.has(added.ref)) {
          return false;
        }
        const zones = yield* zonesThere(added.zones);
        const createdAt = yield* Clock.currentTimeMillis;
        rows = new Map([...rows, [added.ref, { ...added, zones, createdAt, changedAt: null, notRenewed: null }]]);
        return true;
      }),
      change: Effect.fnUntraced(function* ({ ref, description, zones: wanted, value }) {
        if (!rows.has(ref)) {
          return false;
        }
        const zones = yield* zonesThere(wanted);
        const changedAt = yield* Clock.currentTimeMillis;
        put(ref, (row) => ({
          ...row,
          description,
          zones,
          ...(value === undefined
            ? {}
            : { ...value, changedAt, madeAs: value.madeAs ?? row.madeAs, renewal: undefined, notRenewed: null }),
        }));
        return true;
      }),
      login: (ref) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const login = rows.get(ref)?.login;
          return (
            login && {
              code: login.code ?? null,
              passkey: login.passkey?.sealed ?? null,
              previous: isKept(login, now) ? (login.previous?.sealed ?? null) : null,
            }
          );
        }),
      keepLogin: (ref, login) =>
        Effect.suspend(() => {
          put(ref, (row) => ({ ...row, login: { ...row.login, ...login } }));
          return rows.has(ref) ? Effect.void : Effect.die(new Error("There is no such credential"));
        }),
      keepPrevious: (ref, sealed) =>
        Effect.map(Clock.currentTimeMillis, (at) => {
          put(ref, (row) => ({ ...row, login: { ...row.login, previous: { sealed, at } } }));
        }),
      forgetPrevious: Effect.map(Clock.currentTimeMillis, (now) => {
        for (const [ref, { login }] of rows) {
          if (login !== undefined && !isKept(login, now)) {
            const { previous: _previous, ...left } = login;
            put(ref, (row) => ({ ...row, login: left }));
          }
        }
      }),
      claim: (ref) =>
        Effect.map(Clock.currentTimeMillis, (now) => {
          const row = rows.get(ref);
          if (row === undefined || (row.renewal !== undefined && row.renewal.until >= now)) {
            return undefined;
          }
          const id = crypto.randomUUID();
          put(ref, (one) => ({ ...one, renewal: { id, until: now + TURN } }));
          return id;
        }),
      release: (ref, claim) =>
        Effect.sync(() => {
          put(ref, (row) => (row.renewal?.id === claim ? { ...row, renewal: undefined } : row));
        }),
      replace: (ref, sealed) =>
        Effect.sync(() => {
          put(ref, (row) => ({ ...row, sealed, renewal: undefined, notRenewed: null }));
        }),
      noteNotRenewed: (ref, notRenewed) =>
        Effect.sync(() => {
          put(ref, (row) => ({ ...row, notRenewed }));
        }),
      keepFor: (ref, { threadId = null, projectId = null }) =>
        Effect.sync(() => {
          put(ref, (row) => ({ ...row, threadId, projectId }));
        }),
      move: (ref, { to, projectId, sealed, login }) =>
        Effect.sync(() => {
          const row = rows.get(ref);
          if (row === undefined || rows.has(to)) {
            return false;
          }
          const { renewal: _renewal, login: before, ...rest } = row;
          const { sites, previous, passkey } = before ?? {};
          const moved: Login = {
            ...(sites === undefined ? {} : { sites }),
            code: login?.code ?? null,
            ...(previous === undefined || !login?.previous
              ? {}
              : { previous: { ...previous, sealed: login.previous } }),
            ...(passkey && login?.passkey ? { passkey: { ...passkey, sealed: login.passkey } } : {}),
          };
          const all = new Map(rows);
          all.delete(ref);
          all.set(to, {
            ...rest,
            ref: to,
            sealed,
            projectId,
            threadId: null,
            zones: NO_ZONE,
            ...(before === undefined ? {} : { login: moved }),
          });
          rows = all;
          return true;
        }),
      remove: (ref) =>
        Effect.sync(() => {
          rows = new Map([...rows].filter(([one]) => one !== ref));
        }),
    });
  });
