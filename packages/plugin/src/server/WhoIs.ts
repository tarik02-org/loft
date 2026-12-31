import type { ProjectId } from "@loft/domain/Project";
import type { Known } from "@loft/domain/Who";
import type * as Effect from "effect/Effect";

import { Opening } from "../Opening.ts";

/** Somebody in a service outside, as the person knows them. */
export interface Acquaintance {
  readonly name: string;
  /** What the person wrote of them. */
  readonly note: string;
  readonly isBot: boolean;
}

export interface WhoIsOfPlugin {
  /** Who an account is, as far as work in the project may know; nothing for somebody whom the person does not know there. */
  readonly of: (account: {
    readonly who: Known;
    readonly projectId: ProjectId;
  }) => Effect.Effect<Acquaintance | undefined>;
}

/** Says who somebody is to the person, where an approver hears their words. It goes by the account alone. */
export class WhoIs extends Opening<WhoIs, WhoIsOfPlugin>()("@loft/plugin/server/WhoIs") {}
