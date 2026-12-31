import { DraftRpcs } from "@loft/domain/DraftRpcs";
import * as Effect from "effect/Effect";
import * as Rpc from "effect/rpc/Rpc";

import { Drafts } from "./Drafts.ts";

export const draftRpcs = DraftRpcs.toLayer(
  Effect.gen(function* () {
    const drafts = yield* Drafts;
    return DraftRpcs.of({
      "drafts.watch": ({ page }) => drafts.watch(page),
      // The last ones come from a page that closes, and its connection may go with it.
      "drafts.save": ({ page, values, isLast }) => Rpc.uninterruptible(drafts.save(page, values, isLast)),
    });
  }),
);
