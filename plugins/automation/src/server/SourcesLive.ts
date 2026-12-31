import { makeAdded } from "@loft/plugin/Opening";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Sources } from "../contract/Sources.ts";
import type { Source } from "../contract/Sources.ts";

/** Keeps what the plugins that run now can look at. */
export const SourcesLive = Layer.effect(
  Sources,
  Effect.map(makeAdded<Source>(), ({ add, all }) => ({
    add,
    all: Effect.map(all, (there) => there.map(({ thing }) => thing)),
  })),
);
