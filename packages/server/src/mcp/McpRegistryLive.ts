import { MCP, refOf } from "@loft/domain/Equipment";
import { NotFound } from "@loft/domain/error";
import { McpAt, McpServer, McpSignIn } from "@loft/domain/McpServer";
import type { McpServerName, CreateMcpServer } from "@loft/domain/McpServer";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { oncePerMoment } from "@loft/database/Moment";
import { atomically, query, rejectable } from "@loft/database/statements";
import { makeFitting, rows, uuid } from "@loft/database/Store";
import { InstanceNames } from "../catalog/InstanceNames.ts";
import { InstanceNamesLive } from "../catalog/InstanceNamesLive.ts";
import { KeptMcpServer, McpCredentialUser, McpNeeded, McpRegistry, McpSeen } from "./McpRegistry.ts";

const asServers = rows(McpServer);
const encodeAt = Schema.encodeEffect(Schema.fromJsonString(McpAt));
const encodeSignIn = Schema.encodeEffect(Schema.fromJsonString(McpSignIn));
const asNeeded = rows(Schema.Struct({ needed: Schema.NullOr(McpNeeded) }));
const encodeNeeded = Schema.encodeEffect(Schema.fromJsonString(McpNeeded));
const Seen = Schema.fromJsonString(McpSeen);
const asSeen = rows(Schema.Struct({ seen: Schema.NullOr(Seen) }));
const asKept = rows(KeptMcpServer);
const asCredentialUsers = rows(McpCredentialUser);
const encodeSeen = Schema.encodeEffect(Seen);

const ZONED = { table: "mcp_servers", id: "name", named: "mcp_server_zones", whose: "name" };

export const makeMcpRegistry = Effect.fn("makeMcpRegistry")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const names = yield* InstanceNames;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);

  const fitting = (yield* makeFitting())("mcp_servers", McpServer, "name");
  /** What a server said of itself may be large, so only who wants it names it in `more`. */
  const servers = (condition: Statement.Fragment, more = sql.literal("")) => sql`
    SELECT o.name, coalesce(o.title, o.name) AS title, o.at, o.sign_in AS "signIn", ${zonesOf(sql, ZONED, "o")} AS zones${more}
    FROM mcp_servers o WHERE ${condition} ORDER BY o.name
  `;

  /** Whether a row is this server still. That it may be in a private network makes it no other one. */
  const isStill = Effect.fnUntraced(function* ({ name, at }: Pick<McpServer, "name" | "at">) {
    const json = yield* Effect.orDie(encodeAt(at));
    return sql`name = ${name} AND at - 'isPrivate' = ${json}::text::jsonb - 'isPrivate'`;
  });

  const get = Effect.fn("McpRegistry.get")(function* (name: McpServerName) {
    const [server] = yield* query(asServers(servers(sql`o.name = ${name}`)));
    return server ?? (yield* new NotFound({ entity: "McpServer", id: name }));
  });

  const setServerZones = ({ name, zones }: McpServer) => provideSql(setZones(ZONED, name, zones));

  const all = query(asKept(servers(sql`true`, sql.literal(", o.needed, o.seen"))));
  const list = oncePerMoment(() => query(fitting(servers(sql`true`))))(undefined);

  const credentialUsers = sql`
    SELECT o.name, coalesce(o.title, o.name) AS title, used.ref, used.ref = o.sign_in->>'ref' AND o.sign_in->>'_tag' = 'OAuth' AS "isSignIn",
      CASE WHEN o.needed->>'reason' = ANY(${McpNeeded.fields.reason.literals}::text[]) THEN o.needed->>'reason' END AS needed,
      ${zonesOf(sql, ZONED, "o")} AS zones
    FROM mcp_servers o CROSS JOIN LATERAL (
      SELECT o.sign_in->>'ref' AS ref WHERE o.sign_in->>'ref' IS NOT NULL
      UNION SELECT value FROM jsonb_each_text(o.at->'credentials')
    ) used ORDER BY o.name, used.ref
  `.pipe(asCredentialUsers, query);

  const create = Effect.fn("McpRegistry.create")(function* (
    server: McpServer,
    { level }: Pick<CreateMcpServer, "level">,
    newId?: string,
  ) {
    const at = yield* Effect.orDie(encodeAt(server.at));
    const signIn = yield* Effect.orDie(encodeSignIn(server.signIn));
    yield* Effect.gen(function* () {
      yield* sql`
        INSERT INTO mcp_servers (name, title, at, sign_in, made_as)
        VALUES (${server.name}, ${server.title}, ${at}::text::jsonb, ${signIn}::text::jsonb, ${newId ?? null}::uuid)
      `;
      yield* setServerZones(server);
      if (level !== null) {
        yield* names.say(null, refOf(MCP, server.name), level);
      }
    }).pipe(rejectable, atomically, provideSql);
    return server;
  });

  const madeAs = Effect.fn("McpRegistry.madeAs")((newId: string) =>
    Effect.map(query(fitting(servers(sql`o.made_as = ${uuid(newId)}`))), ([made]) => made),
  );

  const save = Effect.fn("McpRegistry.save")(function* (server: McpServer) {
    const at = yield* Effect.orDie(encodeAt(server.at));
    const signIn = yield* Effect.orDie(encodeSignIn(server.signIn));
    const still = yield* isStill(server);
    const saved = yield* Effect.gen(function* () {
      // A sign-in that was started is for the server as it was.
      yield* sql`DELETE FROM sign_ins WHERE mcp_server = ${server.name}`;
      const updated = yield* sql`
        UPDATE mcp_servers SET title = ${server.title}, at = ${at}::text::jsonb, sign_in = ${signIn}::text::jsonb,
          needed = NULL, seen = CASE WHEN ${still} THEN seen END
        WHERE name = ${server.name} RETURNING name
      `;
      if (updated.length > 0) {
        yield* setServerZones(server);
      }
      return updated.length > 0;
    }).pipe(rejectable, atomically, provideSql);
    return saved ? server : yield* new NotFound({ entity: "McpServer", id: server.name });
  });

  const remove = Effect.fn("McpRegistry.remove")(function* (name: McpServerName) {
    yield* Effect.gen(function* () {
      yield* sql`DELETE FROM mcp_servers WHERE name = ${name}`;
      yield* names.forget(refOf(MCP, name));
      yield* sql`DELETE FROM tool_words WHERE name = ${name}`;
      yield* sql`DELETE FROM turned_off WHERE page = ${MCP} AND row = ${name}`;
      yield* sql`
        DELETE FROM said_by_hand WHERE thing->>'set' = ${name} OR starts_with(thing->>'tool', ${`${name}/`})
      `;
    }).pipe(query, atomically, provideSql);
  });

  const setSignIn: McpRegistry["Service"]["setSignIn"] = Effect.fn("McpRegistry.setSignIn")(function* (server, signIn) {
    const json = yield* encodeSignIn(signIn);
    const updated = yield* sql`
      UPDATE mcp_servers SET sign_in = ${json}::text::jsonb, needed = NULL
      WHERE ${yield* isStill(server)} RETURNING name
    `;
    return updated.length > 0;
  }, query);

  const neededInRegistry: McpRegistry["Service"]["needed"] = Effect.fn("McpRegistry.needed")(function* (server) {
    const [row] = yield* asNeeded(sql`SELECT needed FROM mcp_servers WHERE ${yield* isStill(server)}`);
    return row?.needed ?? null;
  }, query);

  const need: McpRegistry["Service"]["need"] = Effect.fn("McpRegistry.need")(function* (server, needed) {
    const json = needed === null ? null : yield* encodeNeeded(needed);
    yield* sql`UPDATE mcp_servers SET needed = ${json}::text::jsonb WHERE ${yield* isStill(server)}`;
  }, query);

  const seenInRegistry = Effect.fn("McpRegistry.seen")((name: McpServerName) =>
    sql`SELECT seen FROM mcp_servers WHERE name = ${name}`.pipe(
      asSeen,
      Effect.map(([row]) => row?.seen ?? null),
      query,
    ),
  );

  const see: McpRegistry["Service"]["see"] = Effect.fn("McpRegistry.see")(function* (server, seen) {
    const json = yield* encodeSeen(seen);
    yield* sql`UPDATE mcp_servers SET seen = ${json} WHERE ${yield* isStill(server)}`;
  }, query);

  return McpRegistry.of({
    all,
    list,
    credentialUsers,
    get,
    create,
    madeAs,
    save,
    remove,
    setSignIn,
    needed: neededInRegistry,
    need,
    seen: seenInRegistry,
    see,
  });
});

export const McpRegistryLive = Layer.effect(McpRegistry, makeMcpRegistry()).pipe(Layer.provide(InstanceNamesLive));
