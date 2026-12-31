import type { OtherService, ServiceId } from "@loft/domain/Connection";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { SignedIn } from "./Connections.ts";

/** A service that a person described, by the ID that is made from its addresses. */
export interface KeptService {
  readonly id: ServiceId;
  readonly other: OtherService;
}

/** The tables `connections` and `other_services`: which credentials are from signing in to a service, and as whom. */
export class ConnectionStore extends Context.Service<
  ConnectionStore,
  {
    /** By their names. One goes with its credential. */
    readonly every: Effect.Effect<ReadonlyArray<SignedIn>>;
    /** In the place of what was said of the same credential, which has to be there. */
    readonly keep: (connection: SignedIn) => Effect.Effect<void>;
    /** The same request may come a second time: that one waits here until the transaction of the first one ends. */
    readonly alone: (request: string) => Effect.Effect<void>;

    /** By their names, also those that have no app yet, or none any more. */
    readonly others: Effect.Effect<ReadonlyArray<KeptService>>;
    /** Those that have an app or a connection. */
    readonly usedOthers: Effect.Effect<ReadonlySet<string>>;
    /** What is said last of one counts. Forgets those of days ago that nobody went on with. */
    readonly saveOther: (service: KeptService) => Effect.Effect<void>;
  }
>()("@loft/server/credentials/ConnectionStore") {}
