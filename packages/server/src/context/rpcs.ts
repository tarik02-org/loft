import { ContextRpcs } from "@loft/domain/ContextRpcs";
import * as Effect from "effect/Effect";

import { Contexts } from "./Contexts.ts";

export const contextRpcs = ContextRpcs.toLayer(
  Effect.gen(function* () {
    const contexts = yield* Contexts;
    return ContextRpcs.of({
      "context.thread": ({ threadId }) => contexts.thread(threadId),
      "context.follow": ({ threadId }) => contexts.follow(threadId),
      "context.part": (name) => contexts.text(name),
      "context.pieces": ({ threadId, withSummedUp }) => contexts.pieces(threadId, { withSummedUp }),
      "context.piece": (name) => contexts.piece(name),
    });
  }),
);
