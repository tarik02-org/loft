import { ReferenceRpcs } from "@loft/domain/ReferenceRpcs";
import * as Effect from "effect/Effect";

import { References } from "./References.ts";

export const referenceRpcs = ReferenceRpcs.toLayer(
  Effect.gen(function* () {
    const references = yield* References;
    return ReferenceRpcs.of({
      "references.find": (selected) => references.find(selected),
      "references.read": (fragment) => references.read(fragment),
    });
  }),
);
