import { pluginOfKind } from "@loft/domain/Storage";
import type { StorageKindId } from "@loft/domain/Storage";
import { BlobProblem } from "@loft/plugin/server/StorageKinds";
import type { StorageKind } from "@loft/plugin/server/StorageKinds";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { StorageKinds } from "./StorageKinds.ts";

export const StorageKindsLive = Layer.sync(StorageKinds, () => {
  const registered = new Map<StorageKindId, StorageKind>();
  return {
    register: (kind) =>
      Effect.acquireRelease(
        Effect.sync(() => registered.set(kind.id, kind)),
        () =>
          Effect.sync(() => {
            // Another one may have its place by now.
            if (registered.get(kind.id) === kind) {
              registered.delete(kind.id);
            }
          }),
      ),
    get: (id) =>
      Effect.suspend(() => {
        const kind = registered.get(id);
        return kind === undefined
          ? Effect.fail(
              new BlobProblem({
                reason: "Unavailable",
                detail: `The plugin that opens this storage (${pluginOfKind(id)}) isn't available`,
              }),
            )
          : Effect.succeed(kind);
      }),
    isThere: (place) => Effect.sync(() => place._tag === "Folder" || registered.has(place.kind)),
  };
});
