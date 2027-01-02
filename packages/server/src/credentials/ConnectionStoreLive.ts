import { query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows } from "@loft/database/Store";
import { Connection, OtherService, ServiceId } from "@loft/domain/Connection";
import { credentialNameOf, OWN_STORE } from "@loft/domain/Credential";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ConnectionStore } from "./ConnectionStore.ts";
import type { SignedIn } from "./Connections.ts";
import type { KeptService } from "./ConnectionStore.ts";

const { problem: _problem, app: _app, lacks: _lacks, scopes: _scopes, ...stored } = Connection.fields;
const asConnections = rows(Schema.Struct(stored));
const { who: _who, ...said } = OtherService.fields;
const asServiceIds = rows(Schema.Struct({ id: ServiceId }));
const asOthers = rows(
  Schema.Struct({
    id: ServiceId,
    ...said,
    whoAt: Schema.NullOr(Schema.String),
    whoField: Schema.NullOr(Schema.String),
  }),
);

export const ConnectionStoreLive = Layer.effect(
  ConnectionStore,
  Effect.map(SqlClient.SqlClient, (sql) => {
    /** Those that something is left of. */
    const inUse = sql`(
      EXISTS (SELECT 1 FROM oauth_apps a WHERE a.service = o.id)
      OR EXISTS (SELECT 1 FROM connections c WHERE c.service = o.id)
    )`;

    const every = sql`
      SELECT ${`${OWN_STORE}/`} || name AS ref, service, address, method, login FROM connections ORDER BY name
    `.pipe(asConnections, query);

    const keep = Effect.fn("ConnectionStore.keep")(({ ref, service, address, method, login }: SignedIn) =>
      Effect.asVoid(
        query(sql`
          INSERT INTO connections (name, service, address, method, login)
          VALUES (${credentialNameOf(ref)}, ${service}, ${address}, ${method}, ${login})
          ON CONFLICT (name) DO UPDATE SET
            service = excluded.service, address = excluded.address, method = excluded.method, login = excluded.login
        `),
      ),
    );

    const alone = Effect.fn("ConnectionStore.alone")((request: string) =>
      Effect.asVoid(query(sql`SELECT pg_advisory_xact_lock(hashtext(${`loft: connection ${request}`}))`)),
    );

    const others = sql`
      SELECT id, name, authorize_url AS authorize, token_url AS token, scopes, pkce, secret_in AS "secretIn",
        who_url AS "whoAt", who_field AS "whoField"
      FROM other_services ORDER BY name, id
    `.pipe(
      asOthers,
      query,
      Effect.map((found) =>
        found.map(({ id, whoAt, whoField, ...other }) => ({
          id,
          other: { ...other, who: whoAt === null || whoField === null ? null : { at: whoAt, field: whoField } },
        })),
      ),
    );

    const usedOthers = Effect.map(
      query(asServiceIds(sql`SELECT o.id FROM other_services o WHERE ${inUse}`)),
      (all) => new Set<string>(all.map(({ id }) => id)),
    );

    const saveOther = Effect.fn("ConnectionStore.saveOther")(
      ({ id, other: { name, authorize, token, scopes, pkce, secretIn, who } }: KeptService) =>
        Effect.flatMap(now, (time) =>
          Effect.andThen(
            query(sql`
            DELETE FROM other_services o
            WHERE o.id <> ${id} AND o.created_at < ${time} - interval '1 day' AND NOT ${inUse}
          `),
            Effect.asVoid(
              query(sql`
              INSERT INTO other_services (id, name, authorize_url, token_url, scopes, pkce, secret_in, who_url, who_field, created_at)
              VALUES (
                ${id}, ${name}, ${authorize}, ${token}, ${scopes}, ${pkce}, ${secretIn}, ${who?.at ?? null},
                ${who?.field ?? null}, ${time}
              )
              ON CONFLICT (id) DO UPDATE SET
                name = excluded.name, scopes = excluded.scopes, pkce = excluded.pkce, secret_in = excluded.secret_in,
                who_field = excluded.who_field
            `),
            ),
          ),
        ),
    );

    return ConnectionStore.of({ every, keep, alone, others, usedOthers, saveOther });
  }),
);
