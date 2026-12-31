import * as Config from "effect/Config";

/** The built app, for the server to serve it itself. Without it, something else does, as Vite in development. */
export const webDirectory = Config.option(Config.String("LOFT_WEB_DIR"));
