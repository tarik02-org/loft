import { EnvironmentId, EnvironmentName } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { NO_ZONE } from "@loft/domain/Zones";

/**
 * Where programs of Loft itself run in a terminal: its own server, whether that is an environment too or not. It is in no
 * catalog, so neither a person nor an agent can have anything run there by it.
 */
export const OWN_SERVER: Environment = {
  id: EnvironmentId.make("00000000-0000-4000-8000-000000000001"),
  name: EnvironmentName.make("own-server"),
  target: { _tag: "Local" },
  zones: NO_ZONE,
};
