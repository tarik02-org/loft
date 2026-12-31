import { ViewRpcs } from "@loft/domain/ViewRpcs";
import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";

import { Views } from "./Views.ts";

export const viewRpcs = ViewRpcs.toLayer(
  Effect.gen(function* () {
    const views = yield* Views;
    return ViewRpcs.of({
      "views.watch": ({ owner, page }) => views.watch(owner, page),
      // The last ones come from a page that closes, and its connection may go with it.
      "views.save": ({ owner, page, values, isLast }) => Rpc.uninterruptible(views.save(owner, page, values, isLast)),
    });
  }),
);
