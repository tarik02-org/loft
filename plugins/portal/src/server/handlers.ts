import * as Effect from "effect/Effect";

import { PortalRpcs } from "../PortalRpcs.ts";
import { Domain } from "./Domain.ts";
import { Portals } from "./Portals.ts";

/** What the app is answered. */
export const handlers = PortalRpcs.toLayer(
  Effect.gen(function* () {
    const domain = yield* Domain;
    const portals = yield* Portals;
    return PortalRpcs.of({
      domain: () => domain.now,
      setDomain: (wanted) => domain.set(wanted.domain),
      checkDomain: () => domain.check,
      portals: () => portals.list,
      openPortal: ({ newId, ...wanted }) => portals.open(wanted, newId),
      closePortal: ({ id }) => portals.close(id),
      listening: ({ projectId }) => portals.listening(projectId),
      enter: ({ label, path }) => portals.enter(label, path),
    });
  }),
);
