import * as Config from "effect/Config";

/** Of this server and the app that belongs to it. */
export const loftVersion = Config.String("LOFT_VERSION").pipe(Config.withDefault("dev"));
