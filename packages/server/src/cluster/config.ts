import * as Config from "effect/Config";
import * as Option from "effect/Option";

export const clusterPort = Config.Port("LOFT_CLUSTER_PORT");
export const clustered = Config.map(Config.option(clusterPort), Option.isSome);
