import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { CraftId } from "./CraftId.ts";

/** A craft as others name it. */
export interface KnownCraft {
  readonly id: CraftId;
  readonly projectId: ProjectId;
  readonly title: string;
  /** Its file, as its place has it: `docs/tides.html`. */
  readonly path: string;
}

/** A page for somebody who is not in Loft. */
export interface PageOutside {
  /** All of it: nothing is loaded for it. */
  readonly html: string;
  /** Has to go along as its `Content-Security-Policy`: anybody's words may be in the page. */
  readonly policy: string;
}

/** The crafts that there are, for a plugin that shows them to others. */
export class CraftPages extends Context.Service<
  CraftPages,
  {
    readonly ofProject: (id: ProjectId) => Effect.Effect<ReadonlyArray<KnownCraft>>;
    /** Nothing for one that is gone. */
    readonly get: (id: CraftId) => Effect.Effect<KnownCraft | undefined>;
    /** The version that an agent has shown last, whatever has become of the file since. */
    readonly page: (id: CraftId) => Effect.Effect<PageOutside | undefined>;
  }
>()("crafts/CraftPages") {}
