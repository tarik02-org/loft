import type { SecretList as Listed, ServerKey } from "@loft/domain/Secret";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/**
 * All that is secret here, for people to see what there is, what uses it and what is wrong with it. It opens values to
 * compare them, and tells none, nor a part of one or a hash.
 */
export class SecretList extends Context.Service<
  SecretList,
  {
    readonly all: Effect.Effect<Listed>;
    /** Of the key that everything else is sealed with. */
    readonly serverKey: Effect.Effect<ServerKey>;
  }
>()("@loft/server/keychain/SecretList") {}
