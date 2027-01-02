import { atomically, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { rows, uuid } from "@loft/database/Store";
import { OAuthApp } from "@loft/domain/Connection";
import type { ChangeOAuthApp, OAuthAppId } from "@loft/domain/Connection";
import { NotFound, Rejected } from "@loft/domain/error";
import * as PercentCode from "@loft/utils/PercentCode";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Secrets } from "../secrets/Secrets.ts";
import { KnownSecrets } from "../secrets/KnownSecrets.ts";
import { OAuthApps } from "./OAuthApps.ts";
import type { KnownAs, OpenedApp } from "./OAuthApps.ts";

const { id, service, address, clientId, callback } = OAuthApp.fields;
const asApps = rows(Schema.Struct({ ...OAuthApp.fields, name: Schema.NullOr(Schema.String) }));
const asSealed = rows(
  Schema.Struct({ id, service, address, clientId, callback, sealed: Schema.NullOr(Schema.Uint8Array) }),
);
const asKnown = rows(Schema.Struct({ service, address, clientId }));
const asIds = rows(Schema.Struct({ id }));

/** A secret must not open as that of another service, which would be told it. */
export const appPlace = ({ service: of, address: at, clientId: as }: KnownAs) =>
  ["oauth-client", of, at, as].map(PercentCode.encode).join(" ");

export const makeOAuthApps = Effect.fn("makeOAuthApps")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);

  const { know } = yield* KnownSecrets;
  const opened = Effect.fnUntraced(function* (condition: Statement.Fragment) {
    const [row] = yield* sql`
      SELECT id::text, service, address, client_id AS "clientId", callback, sealed FROM oauth_apps WHERE ${condition}
    `.pipe(asSealed, query);
    if (row === undefined) {
      return undefined;
    }
    const { sealed, ...app } = row;
    const secret =
      sealed === null
        ? null
        : // Sealed with another server's key, it is as good as none: it has to be entered again.
          yield* Effect.catchTag(secrets.open(sealed, appPlace(app)), "SealBroken", () => Effect.undefined);
    know(appPlace(app), [secret]);
    return secret === undefined ? undefined : ({ ...app, client: { id: app.clientId, secret } } satisfies OpenedApp);
  });
  const knownAs = (known: KnownAs) =>
    opened(sql`service = ${known.service} AND address = ${known.address} AND client_id = ${known.clientId}`);

  const list = sql`
    SELECT id::text, name, service, address, client_id AS "clientId", sealed IS NOT NULL AS "hasSecret", callback
    FROM oauth_apps ORDER BY service, address, created_at, id
  `.pipe(asApps, query);

  const get = Effect.fn("OAuthApps.get")((one: OAuthAppId) => opened(sql`id = ${uuid(one)}`));

  const knownAsInApps = Effect.fn("OAuthApps.knownAs")(knownAs);

  const create: OAuthApps["Service"]["create"] = Effect.fn("OAuthApps.create")(
    function* ({ name, secret, callback: comesTo = null, ...known }, newId) {
      const sealed = secret === null ? null : yield* secrets.seal(secret, appPlace(known));
      const [made] = yield* sql`
        INSERT INTO oauth_apps (id, name, service, address, client_id, sealed, callback, created_at) VALUES (
          ${newId ?? sql`DEFAULT`}, ${name}, ${known.service}, ${known.address}, ${known.clientId}, ${sealed},
          ${comesTo}, ${yield* now}
        )
        ON CONFLICT (service, address, client_id) DO NOTHING RETURNING id::text
      `.pipe(asIds, query);
      if (made === undefined) {
        return yield* new Rejected({
          reason: { _tag: "NameTaken" },
          detail: `An OAuth app with this client ID at ${new URL(known.address).host} already exists`,
        });
      }
      return made.id;
    },
    atomically,
    provideSql,
  );

  const change = Effect.fn("OAuthApps.change")(
    function* ({ id: of, name, secret, callback: comesTo }: ChangeOAuthApp) {
      const [app] = yield* sql`
        UPDATE oauth_apps SET name = ${name ?? sql`name`},
          callback = ${comesTo === undefined ? sql`callback` : comesTo}
        WHERE id = ${uuid(of)}
        RETURNING service, address, client_id AS "clientId"
      `.pipe(asKnown, query);
      if (app === undefined) {
        return yield* new NotFound({ entity: "App", id: of });
      }
      if (secret !== undefined) {
        const sealed = yield* secrets.seal(secret, appPlace(app));
        yield* query(sql`UPDATE oauth_apps SET sealed = ${sealed} WHERE id = ${uuid(of)}`);
      }
    },
    atomically,
    provideSql,
  );

  const remove = Effect.fn("OAuthApps.remove")((of: OAuthAppId) =>
    Effect.asVoid(query(sql`DELETE FROM oauth_apps WHERE id = ${uuid(of)}`)),
  );

  return OAuthApps.of({ list, get, knownAs: knownAsInApps, create, change, remove });
});

export const OAuthAppsLive = Layer.effect(OAuthApps, makeOAuthApps());
