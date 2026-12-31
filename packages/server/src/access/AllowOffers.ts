import type { NotFound, Rejected } from "@loft/domain/error";
import type { Thing } from "@loft/domain/Permission";
import type { ProjectId } from "@loft/domain/Project";
import type { Repeated } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface AllowOffer extends Repeated {
  /** What the project of the thread is inside of: there it would be allowed. */
  readonly projectId: ProjectId;
}

/**
 * Offers people to always allow in a project what they allow by hand there again and again, which they would else have to
 * put among its rules themselves.
 */
export class AllowOffers extends Context.Service<
  AllowOffers,
  {
    /** One at a time, in the thread where the person has allowed it last. Nothing that a rule there would not change. */
    readonly in: (id: ThreadId) => Effect.Effect<AllowOffer | null, NotFound>;
    /** With `keep` it is among the rules of the project from then on. It is not offered there again, whatever they say. */
    readonly answer: (id: ProjectId, thing: Thing, keep: boolean) => Effect.Effect<void, NotFound | Rejected>;
  }
>()("@loft/server/access/AllowOffers") {}
