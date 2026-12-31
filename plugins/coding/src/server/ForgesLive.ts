import { makeAdded } from "@loft/plugin/Opening";
import type { Added } from "@loft/plugin/Opening";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import type { ForgeAdapter } from "../contract/Adapters.ts";
import { Forges } from "./Forges.ts";

const byKind = (all: ReadonlyArray<Added<ForgeAdapter>>) => new Map(all.map(({ thing }) => [thing.forge.kind, thing]));

export const ForgesLive = Layer.effect(
  Forges,
  Effect.map(makeAdded<ForgeAdapter>(), ({ add, all, changes }) => ({
    take: add,
    adapters: Effect.map(all, byKind),
    changes: Stream.map(changes, byKind),
  })),
);
