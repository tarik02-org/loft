import * as Effect from "effect/Effect";

import { CraftRpcs } from "../CraftRpcs.ts";
import { Crafts } from "./Crafts.ts";

/** What the app is answered. */
export const handlers = CraftRpcs.toLayer(
  Effect.map(Crafts, (crafts) =>
    CraftRpcs.of({
      list: ({ projectId }) => crafts.list(projectId),
      follow: ({ projectId, file }) => crafts.follow(projectId, file),
      page: ({ projectId, file, version }) =>
        version === null
          ? Effect.map(crafts.now(projectId, file), ({ page }) => page)
          : crafts.version(projectId, file, version),
    }),
  ),
);
