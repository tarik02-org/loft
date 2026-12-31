import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ServiceProblem } from "./ServiceProblem.ts";

/**
 * What has the system start Loft when its user signs in, and again whenever it ends: launchd, systemd or the tasks of
 * Windows. None of it needs an administrator.
 */
export class ServiceManager extends Context.Service<
  ServiceManager,
  {
    /** Writes down what is to be started. Answers whether that is another one than before. */
    readonly put: Effect.Effect<boolean, ServiceProblem>;
    /** Starts it now, and at each sign-in from now on. */
    readonly start: Effect.Effect<void, ServiceProblem>;
    /** Has the system start it no more. Answers whether it tells the one that runs to end, too. */
    readonly halt: Effect.Effect<boolean, ServiceProblem>;
    /** Once nothing runs any more. */
    readonly remove: Effect.Effect<void, ServiceProblem>;
  }
>()("@loft/server/service/ServiceManager") {}
