import type { Stored } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import type { RepositoryId } from "@loft/domain/Repository";
import { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

export const StoredCheckout = Schema.Struct({
  environmentId: EnvironmentId,
  path: Schema.String,
  remote: Schema.NullOr(Schema.String),
});
export type StoredCheckout = typeof StoredCheckout.Type;

export const KnownRemote = Schema.Struct({ zoneId: ZoneId, remote: Schema.String });

export const PlacedCheckout = Schema.Struct({
  projectId: ProjectId,
  environmentId: EnvironmentId,
  path: Schema.String,
  /** Whether it is a folder of the project or in one, or nobody has said yet in which folders that works there. */
  isFolder: Schema.Boolean,
});
export type PlacedCheckout = typeof PlacedCheckout.Type;

/**
 * The table `seen_checkouts`: where agents have been without a word. What is asked of it is asked together with the
 * folders of projects, which are in a layer above: a person's word on a checkout counts before what was seen.
 */
export class CheckoutStore extends Context.Service<
  CheckoutStore,
  {
    /** Every row, of all projects. */
    readonly all: Stored<ReadonlyArray<StoredCheckout>>;
    /** Of a project, in environments that it has now, in the order in which they came. */
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<StoredCheckout>>;
    /** Of all projects in these environments, whether they are attached now or not: what is in there stays. */
    readonly at: (ids: ReadonlyArray<EnvironmentId>) => Stored<ReadonlyArray<PlacedCheckout>>;
    /** From where all of them are, or those of these projects and those directly inside them. */
    readonly remotes: (within?: ReadonlyArray<ProjectId>) => Stored<ReadonlyArray<typeof KnownRemote.Type>>;
    /** Where a folder of a project is, whether it is a checkout or not. */
    readonly placeOf: (id: RepositoryId) => Stored<Pick<StoredCheckout, "environmentId" | "path"> | undefined>;
    readonly see: (id: ProjectId, checkout: StoredCheckout) => Stored<void>;
    readonly forget: (id: ProjectId, checkout: Pick<StoredCheckout, "environmentId" | "path">) => Stored<void>;
  }
>()("@loft/server/repositories/CheckoutStore") {}
