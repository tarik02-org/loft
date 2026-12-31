import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type { LinkAnswer } from "./linkAnswers.ts";

/** Loft Link, which the app brings along for the system that it is made for. It goes on without the app once it runs. */
export class LinkProgram extends Context.Service<
  LinkProgram,
  {
    /** Not for each system there is one. */
    readonly isThere: Effect.Effect<boolean>;
    /** What it answers, one after the other. Whatever goes wrong is an answer too. */
    readonly ask: (args: ReadonlyArray<string>) => Stream.Stream<LinkAnswer>;
  }
>()("@loft/desktop/LinkProgram") {}
