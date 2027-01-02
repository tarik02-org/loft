import type { EnvironmentUnavailable } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import type { Patch, RepositoryId, RepositoryProblem, Since } from "@loft/domain/Repository";
import type { NotFound } from "@loft/domain/error";
import type { ByteSource } from "@loft/utils/ByteSource";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Changes, Checkout, Counted } from "../Changes.ts";

/** Which changes somebody wants to see. */
interface Wanted {
  readonly since: Since;
  readonly counted: Counted;
}

type Trouble = NotFound | RepositoryProblem | EnvironmentUnavailable;

/** What has changed in checkouts. Git runs in their environments. */
export class CheckoutChanges extends Context.Service<
  CheckoutChanges,
  {
    /** The checkouts that a project shows. */
    readonly checkouts: (id: ProjectId) => Effect.Effect<ReadonlyArray<Checkout>>;
    readonly changes: (id: RepositoryId, wanted: Wanted) => Effect.Effect<Changes, Trouble>;
    readonly patch: (
      id: RepositoryId,
      wanted: Wanted,
      file: {
        readonly path: string;
        /** What a renamed one was called. */
        readonly from?: string | undefined;
        /** With all lines that have not changed. */
        readonly isWhole?: boolean | undefined;
      },
    ) => Effect.Effect<Patch, Trouble>;
    /** What Git keeps under this name, as it is. */
    readonly blob: (id: RepositoryId, blob: string) => Effect.Effect<ByteSource<Trouble>, Trouble>;
  }
>()("coding/CheckoutChanges") {}
