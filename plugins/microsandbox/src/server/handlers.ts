import * as Effect from "effect/Effect";

import { MicrosandboxRpcs } from "../MicrosandboxRpcs.ts";
import { makeOnEnvironments } from "./onEnvironments.ts";
import { Servers } from "./Servers.ts";

/** What the app is answered. */
export const handlers = MicrosandboxRpcs.toLayer(
  Effect.gen(function* () {
    const servers = yield* Servers;
    const onEnvironments = yield* makeOnEnvironments;
    return MicrosandboxRpcs.of({
      servers: () => servers.list,
      statuses: () => servers.statuses,
      invite: () => servers.invite,
      uninvite: () => servers.uninvite,
      missing: ({ environmentId }) => onEnvironments.missing(environmentId),
      addOn: ({ environmentId, origin, folders }) => onEnvironments.add(environmentId, origin, folders),
      newKey: ({ providerId }) => servers.newKey(providerId),
      limit: ({ providerId, most, together }) => servers.limit(providerId, most, together),
      remove: ({ providerId }) => servers.remove(providerId),
    });
  }),
);
