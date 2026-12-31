import * as Config from "effect/Config";

/** Whether commands may run on the machine of the server, where they can read its `secrets.key`. */
export const allowsLocal = Config.Boolean("LOFT_LOCAL_ENVIRONMENT").pipe(Config.withDefault(false));
