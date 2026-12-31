import { ModelId } from "@loft/domain/Model";
import * as Effect from "effect/Effect";

import { engineContract } from "../src/testing/engineContract.ts";
import { makeSimpleEngine } from "../src/testing/SimpleEngine.ts";
import type { SimpleOptions } from "../src/testing/SimpleEngine.ts";

const contractOf = (name: string, keeps: NonNullable<SimpleOptions["keeps"]>) => {
  engineContract({
    name,
    model: ModelId.make("simple/echo"),
    make: (use) => Effect.scoped(use(makeSimpleEngine({ store: new Map(), keeps }))),
  });
};
contractOf("a program whose records come late", "late");
contractOf("a program that takes late results", "at once");
