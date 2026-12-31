import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Shared from "@loft/domain/testing/forFile";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** What a file has from its first line to its last test, with what Node has for it. */
export const forFile = <A, E>(effect: Effect.Effect<A, E, Scope.Scope | NodeServices.NodeServices>) =>
  Shared.forFile(Effect.provide(effect, NodeServices.layer));
