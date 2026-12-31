import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { ProgramAbout } from "./ProgramAbout.ts";
import type { ServiceProblem } from "./ServiceProblem.ts";

/** The program that runs now, with the Loft in it: what is installed, or what the installed one is updated to. */
export class Brought extends Context.Service<
  Brought,
  {
    readonly about: ProgramAbout;
    /** Its file. */
    readonly program: string;
    /** Puts the Loft in it into a folder. */
    readonly unpack: (to: string) => Effect.Effect<void, ServiceProblem>;
  }
>()("@loft/server/service/Brought") {}
