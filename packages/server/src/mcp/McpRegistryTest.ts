import { NotFound, Rejected } from "@loft/domain/error";
import { placeOf } from "@loft/domain/McpServer";
import type { McpServer, McpServerName } from "@loft/domain/McpServer";
import { onlyIn } from "@loft/domain/Zones";
import type { Zones } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { McpRegistry } from "./McpRegistry.ts";
import type { KeptMcpServer } from "./McpRegistry.ts";

interface Row extends KeptMcpServer {
  readonly madeAs: string | undefined;
}
type Placed = Pick<McpServer, "name" | "at">;

/** As the database gives them back. */
const written = (zones: Zones): Zones =>
  zones._tag === "All" ? { ...zones, except: zones.except.toSorted() } : onlyIn(...zones.zoneIds.toSorted());
const plain = ({ name, title, at, signIn, zones }: McpServer): McpServer => ({
  name,
  title,
  at,
  signIn,
  zones: written(zones),
});

/** `McpRegistry` in memory. It says nothing of its servers to settings, and does not ask whether there are such zones. */
export const McpRegistryTest = Layer.sync(McpRegistry, () => {
  const rows = new Map<McpServerName, Row>();

  const list = Effect.sync(() => [...rows.values()].toSorted((one, other) => (one.name < other.name ? -1 : 1)));
  const still = ({ name, at }: Placed) => {
    const row = rows.get(name);
    return row !== undefined && placeOf(row.at) === placeOf(at) ? row : undefined;
  };
  /** Answers whether it is still there. */
  const change = (server: Placed, more: Partial<Row>) =>
    Effect.sync(() => {
      const row = still(server);
      if (row !== undefined) {
        rows.set(row.name, { ...row, ...more });
      }
      return row !== undefined;
    });

  return McpRegistry.of({
    all: Effect.map(list, (all) => all.map((row) => Object.assign(plain(row), { needed: row.needed, seen: row.seen }))),
    list: Effect.map(list, (all) => all.map(plain)),
    credentialUsers: Effect.map(list, (all) =>
      all.flatMap(({ name, title, at, signIn, zones, needed }) => {
        const own = signIn._tag === "None" ? null : signIn.ref;
        const given = at._tag === "Command" ? Object.values(at.credentials) : [];
        return [...new Set([...(own === null ? [] : [own]), ...given])].toSorted().map((ref) => ({
          name,
          title,
          ref,
          zones,
          isSignIn: ref === own && signIn._tag === "OAuth",
          needed: needed?.reason ?? null,
        }));
      }),
    ),
    get: (name) =>
      Effect.suspend(() => {
        const row = rows.get(name);
        return row === undefined ? new NotFound({ entity: "McpServer", id: name }) : Effect.succeed(plain(row));
      }),
    create: (server, _options, madeAs) =>
      Effect.suspend(() => {
        if (rows.has(server.name)) {
          return new Rejected({ reason: { _tag: "NameTaken" }, detail: `There is a server called ${server.name}` });
        }
        rows.set(server.name, { ...plain(server), needed: null, seen: null, madeAs });
        return Effect.succeed(server);
      }),
    madeAs: (newId) =>
      Effect.map(list, (all) => {
        const row = all.find(({ madeAs }) => madeAs === newId);
        return row === undefined ? undefined : plain(row);
      }),
    save: (server) =>
      Effect.suspend(() => {
        const row = rows.get(server.name);
        if (row === undefined) {
          return new NotFound({ entity: "McpServer", id: server.name });
        }
        rows.set(server.name, {
          ...row,
          ...plain(server),
          needed: null,
          seen: placeOf(row.at) === placeOf(server.at) ? row.seen : null,
        });
        return Effect.succeed(server);
      }),
    remove: (name) => Effect.sync(() => void rows.delete(name)),
    setSignIn: (server, signIn) => change(server, { signIn, needed: null }),
    needed: (server) => Effect.sync(() => still(server)?.needed ?? null),
    need: (server, needed) => Effect.asVoid(change(server, { needed })),
    seen: (name) => Effect.sync(() => rows.get(name)?.seen ?? null),
    see: (server, seen) => Effect.asVoid(change(server, { seen })),
  });
});
