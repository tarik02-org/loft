import { asked } from "@loft/database/Store";
import { Belongings } from "@loft/plugin/server/Belongings";
import * as Effect from "effect/Effect";

import { quietly } from "./discreetly.ts";
import { MemoryStore } from "./MemoryStore.ts";

/** Those of projects. */
export const belongings = Belongings.addMade(
  Effect.map(MemoryStore, (store) => ({
    one: "memory",
    several: "memories",
    of: (ids) => quietly(asked(store.ofProjects(ids))),
  })),
);
