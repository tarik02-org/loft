import { rows, uuid } from "@loft/database/Store";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PortRef } from "../Port.ts";
import { LedAddress, OpenPort, PortStore } from "./PortStore.ts";

const asOpen = rows(OpenPort);
const asLed = rows(LedAddress);

export const makePortStore = Effect.fn("makePortStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const open = ({ projectId, environmentId, port }: PortRef) =>
    Effect.asVoid(sql`
      INSERT INTO plugin_aperture.ports (project_id, environment_id, port)
      VALUES (${uuid(projectId)}, ${uuid(environmentId)}, ${port}) ON CONFLICT DO NOTHING
    `);
  return PortStore.of({
    openIn: (id) =>
      asOpen(sql`
        SELECT environment_id::text AS "environmentId", port FROM plugin_aperture.ports WHERE project_id = ${uuid(id)}
      `),
    ledIn: (id) =>
      asLed(sql`
        SELECT address, environment_id::text AS "environmentId", port FROM plugin_aperture.addresses
        WHERE project_id = ${uuid(id)} ORDER BY address
      `),
    open,
    close: Effect.fn("PortStore.close")(function* ({ projectId, environmentId, port }) {
      yield* sql`
        DELETE FROM plugin_aperture.ports
        WHERE project_id = ${uuid(projectId)} AND environment_id = ${uuid(environmentId)} AND port = ${port}
      `;
    }),
    lead: Effect.fn("PortStore.lead")(function* (ref, address) {
      yield* open(ref);
      yield* sql`
        INSERT INTO plugin_aperture.addresses (project_id, address, environment_id, port)
        VALUES (${uuid(ref.projectId)}, ${address}, ${uuid(ref.environmentId)}, ${ref.port})
        ON CONFLICT (project_id, address) DO UPDATE SET environment_id = excluded.environment_id, port = excluded.port
      `;
    }, sql.withTransaction),
    unlead: Effect.fn("PortStore.unlead")(function* (id, address) {
      yield* sql`DELETE FROM plugin_aperture.addresses WHERE project_id = ${uuid(id)} AND address = ${address}`;
    }),
  });
});

export const PortStoreLive = Layer.effect(PortStore, makePortStore());
