import type { Rejected } from "@loft/domain/error";
import type { ReleaseNotes } from "@loft/domain/Updatable";
import type { RestartMode } from "@loft/domain/Update";
import type { UpdateState } from "@loft/domain/UpdateState";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

/** For people, and how much of it is done, from 0 to 1, where somebody knows. */
export interface UpdateStep {
  readonly step:
    | "Restarting the server"
    | "Checking"
    | "Downloading"
    | "Starting the new version"
    | "Waiting for agents to finish a step";
  readonly part: number | null;
}

/** Newer versions of Loft itself. */
export class Updates extends Context.Service<
  Updates,
  {
    readonly restart: (server: string, mode: RestartMode) => Effect.Effect<void, Rejected>;
    readonly state: Effect.Effect<UpdateState & { readonly notes?: ReleaseNotes | undefined }>;
    /** How far the one is that is on its way, if there is one. */
    readonly step: Effect.Effect<UpdateStep | undefined>;
    /** Looks now, and takes a newer version if the settings say so. */
    readonly look: Effect.Effect<void>;
    /** The same for a person who asks for it, also where the settings say that nobody looks. */
    readonly check: Effect.Effect<void>;
    /** Has the newer version take the place of this one. Answers once that is on its way. */
    readonly update: Effect.Effect<void, Rejected>;
  }
>()("@loft/server/updates/Updates") {}
