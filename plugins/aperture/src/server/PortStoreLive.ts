import { rows, uuid } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import type { PortRef } from "../Port.ts";
import { LedAddress, OpenPort, PortStore } from "./PortStore.ts";

const asOpen = rows(OpenPort);
const asLed = rows(LedAddress);

export const makePortStore = Effect.fn("makePortStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const open = Effect.fn("PortStore.open")(({ projectId, environmentId, port }: PortRef) =>
    Effect.asVoid(sql`
      INSERT INTO plugin_aperture.ports (project_id, environment_id, port)
      VALUES (${uuid(projectId)}, ${uuid(environmentId)}, ${port}) ON CONFLICT DO NOTHING
    `),
  );

  const openIn = Effect.fn("PortStore.openIn")((id: ProjectId) =>
    asOpen(sql`
      SELECT environment_id::text AS "environmentId", port FROM plugin_aperture.ports WHERE project_id = ${uuid(id)}
    `),
  );

  const ledIn = Effect.fn("PortStore.ledIn")((id: ProjectId) =>
    asLed(sql`
      SELECT address, environment_id::text AS "environmentId", port FROM plugin_aperture.addresses
      WHERE project_id = ${uuid(id)} ORDER BY address
    `),
  );

  const close = Effect.fn("PortStore.close")(function* ({ projectId, environmentId, port }: PortRef) {
    yield* sql`
      DELETE FROM plugin_aperture.ports
      WHERE project_id = ${uuid(projectId)} AND environment_id = ${uuid(environmentId)} AND port = ${port}
    `;
  });

  const lead = Effect.fn("PortStore.lead")(function* (ref: PortRef, address: string) {
    yield* open(ref);
    yield* sql`
      INSERT INTO plugin_aperture.addresses (project_id, address, environment_id, port)
      VALUES (${uuid(ref.projectId)}, ${address}, ${uuid(ref.environmentId)}, ${ref.port})
      ON CONFLICT (project_id, address) DO UPDATE SET environment_id = excluded.environment_id, port = excluded.port
    `;
  }, sql.withTransaction);

  const unlead = Effect.fn("PortStore.unlead")(function* (id: ProjectId, address: string) {
    yield* sql`DELETE FROM plugin_aperture.addresses WHERE project_id = ${uuid(id)} AND address = ${address}`;
  });

  return PortStore.of({ openIn, ledIn, open, close, lead, unlead });
});

export const PortStoreLive = Layer.effect(PortStore, makePortStore());
