import * as Config from "effect/Config";
import * as Option from "effect/Option";

/** The folder of a Loft that somebody has installed for themselves with `loft service`, which alone sets this. */
export const serviceFolder = Config.option(Config.String("LOFT_SERVICE_DIR"));

/** Whether this server is on the person's own computer, for them alone, and not one that somebody has deployed. */
export const isOnOwnComputer = Config.map(serviceFolder, Option.isSome);
