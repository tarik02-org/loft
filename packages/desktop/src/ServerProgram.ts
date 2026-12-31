import type { LocalServerAnswer } from "@loft/domain/LocalServer";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

/** Loft's server as one file, which the app brings along for its system. What it installs goes on without the app. */
export class ServerProgram extends Context.Service<
  ServerProgram,
  {
    /** Not for each system there is one. */
    readonly isThere: Effect.Effect<boolean>;
    /** What `loft service` answers, one after the other. Whatever goes wrong is an answer too. */
    readonly ask: (args: ReadonlyArray<string>) => Stream.Stream<LocalServerAnswer>;
  }
>()("@loft/desktop/ServerProgram") {}
