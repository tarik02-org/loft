import type { PluginItemKind } from "@loft/domain/Plugin";
import type { PluginItems } from "@loft/plugin/server/Items";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Result from "effect/Result";

import { ItemKinds } from "./ItemKinds.ts";

export const makeItemKinds = () => {
  const kinds = new Map<PluginItemKind, PluginItems>();
  return ItemKinds.of({
    register: (items) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          kinds.set(items.kind, items);
        }),
        () => Effect.sync(() => kinds.delete(items.kind)),
      ),
    // One that throws would break every run of the thread from then on. The plain text does as well.
    readingOf: (item) =>
      Option.flatten(Result.getSuccess(Result.try(() => kinds.get(item.kind)?.reading(item) ?? Option.none()))),
  });
};

export const ItemKindsLive = Layer.sync(ItemKinds, makeItemKinds);
