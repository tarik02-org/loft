import type { NotFound } from "@loft/domain/error";
import type { Instance } from "@loft/domain/Instance";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";

/** Tells what there is of something now: MCP servers, or accounts of a plugin. */
export interface InstanceSource {
  readonly list: Effect.Effect<ReadonlyArray<Instance>>;
  /** Gives one another name. What settings and projects say of it is not its matter. */
  readonly rename?: (instance: Instance, name: string) => Effect.Effect<void>;
}

/** All that threads can work with, whoever has it. What a plugin has is there for as long as that runs. */
export class Instances extends Context.Service<
  Instances,
  {
    readonly register: (source: InstanceSource) => Effect.Effect<void, never, Scope.Scope>;
    /** By their refs. */
    readonly list: Effect.Effect<ReadonlyArray<Instance>>;
    /** Fails if it is gone by now, or whoever has it gives no names: then nothing else may go by the new one. */
    readonly rename: (instance: Instance, name: string) => Effect.Effect<void, NotFound>;
  }
>()("@loft/server/equipment/Instances") {}
