import type { Stored } from "@loft/database/Store";
import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { Craft } from "../Craft.ts";
import type { CraftId } from "../contract/CraftId.ts";

export const Page = Schema.Struct({ number: Schema.Int, page: Schema.String });
export type Page = typeof Page.Type;

export interface Shown {
  readonly projectId: ProjectId;
  readonly file: FileAddress;
  readonly title: string;
  readonly page: string;
}

/** Which file one is of. */
type CraftOf = Pick<Shown, "file" | "projectId" | "title">;

/** The tables `crafts` and `versions`. */
export class CraftStore extends Context.Service<
  CraftStore,
  {
    /** Those of a project, the one that was shown last first. */
    readonly of: (id: ProjectId) => Stored<ReadonlyArray<Craft>>;
    readonly get: (id: CraftId) => Stored<CraftOf | undefined>;
    /** Keeps what was shown, and answers with its number: that of the last version, if this is the same. */
    readonly keep: (shown: Shown) => Stored<number>;
    /** The last one, or that with a number. */
    readonly page: (id: ProjectId, file: FileAddress, number?: number) => Stored<Page | undefined>;
    /** Another project has the same of its own, with all versions. */
    readonly copyAll: (from: ProjectId, to: ProjectId) => Stored<void>;
    /** The number of the last one. */
    readonly last: (id: ProjectId, file: FileAddress) => Stored<number | undefined>;
  }
>()("@loft/plugin-crafts/server/CraftStore") {}
