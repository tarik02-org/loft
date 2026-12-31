import { ChangeRpcs } from "@loft/domain/ChangeRpcs";
import * as Effect from "effect/Effect";

import { Changes } from "./Changes.ts";

export const changeRpcs = ChangeRpcs.toLayer(
  Effect.gen(function* () {
    const { topics } = yield* Changes;
    return ChangeRpcs.of({ "changes.watch": () => topics });
  }),
);
