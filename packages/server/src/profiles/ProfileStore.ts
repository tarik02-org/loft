import type { Stored } from "@loft/database/Store";
import type { Rejected } from "@loft/domain/error";
import type { Profile, ProfileId, SaveProfile } from "@loft/domain/Profile";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** Profiles as people save them. No two are called the same, however that is written. */
export class ProfileStore extends Context.Service<
  ProfileStore,
  {
    /** By their names, without those that cannot be read. */
    readonly list: Stored<ReadonlyArray<Profile>>;
    /** One that cannot be read is a defect, and not one that is gone. */
    readonly get: (id: string) => Stored<Profile | undefined>;
    readonly add: (input: SaveProfile, newId?: string) => Effect.Effect<ProfileId, Rejected>;
    /** Changes nothing where there is none. */
    readonly change: (id: string, input: SaveProfile) => Effect.Effect<void, Rejected>;
    readonly remove: (id: string) => Stored<void>;
  }
>()("@loft/server/profiles/ProfileStore") {}
