import type { Rejected } from "@loft/domain/error";
import type { UpdateState } from "@loft/domain/UpdateState";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Brought, BuildPlace } from "./brought.ts";
import type { OwnBuild } from "./OwnBuilds.ts";

/** The app that this server shows: its own, or one that an agent has made, until another version of Loft starts. */
export class OwnApp extends Context.Service<
  OwnApp,
  {
    /** The folder with its files; none where something else serves the app, as Vite in development. */
    readonly root: () => string | undefined;
    /** What an agent has made of it is called so here. */
    readonly name: () => string | undefined;
    readonly running: Effect.Effect<Omit<NonNullable<UpdateState["build"]>, "isOverSigned"> | null>;
    readonly of: (place: BuildPlace) => Effect.Effect<OwnBuild | undefined>;
    /** Takes what is in a folder, where that is a build of the app. Refuses one that makes other requests than this one. */
    readonly take: (from: string, brought: typeof Brought.Type) => Effect.Effect<OwnBuild | undefined, Rejected>;
    readonly remove: (name: string) => Effect.Effect<void>;
    readonly show: (name: string) => Effect.Effect<void, Rejected>;
    readonly goBack: Effect.Effect<void>;
  }
>()("@loft/server/updates/OwnApp") {}
