import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { together } from "@loft/database/together";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { ServerId } from "../Browser.ts";
import { ServerStore, StoredServer } from "./ServerStore.ts";

const asServers = rows(StoredServer);
const asAdded = rows(Schema.Struct({ id: ServerId, name: Schema.String }));
const asNames = rows(Schema.Struct({ name: Schema.String }));

export const makeServerStore = Effect.fn("makeServerStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Asked for each message, with what other plugins have.
  const all = asServers(
    together(
      sql,
      sql`
    SELECT id::text, name, address, credential, account, place, place_id AS "placeId"
    FROM plugin_aperture.servers ORDER BY created_at
  `,
    ),
  );

  const add = Effect.fn("ServerStore.add")(
    ({ name, address, credential, account, place, placeId }: Omit<StoredServer, "id">) =>
      Effect.flatMap(now, (time) =>
        sql`
        INSERT INTO plugin_aperture.servers (name, address, credential, account, place, place_id, created_at)
        VALUES (${name}, ${address}, ${credential}, ${account}, ${place}, ${placeId}, ${time})
        ON CONFLICT (address, credential) DO UPDATE SET
          account = excluded.account, place = excluded.place, place_id = excluded.place_id
        RETURNING id::text, name
      `.pipe(asAdded, inserted),
      ),
  );

  const rename = Effect.fn("ServerStore.rename")(function* (id: ServerId, name: string) {
    yield* sql`UPDATE plugin_aperture.servers SET name = ${name} WHERE id = ${uuid(id)}`;
  });

  const remove = Effect.fn("ServerStore.remove")((id: ServerId) =>
    Effect.map(
      asNames(sql`DELETE FROM plugin_aperture.servers WHERE id = ${uuid(id)} RETURNING name`),
      ([gone]) => gone?.name,
    ),
  );

  return ServerStore.of({ all, add, rename, remove });
});

export const ServerStoreLive = Layer.effect(ServerStore, makeServerStore());
