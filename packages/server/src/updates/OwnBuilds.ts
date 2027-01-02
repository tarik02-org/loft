import type { Rejected } from "@loft/domain/error";
import type { BuildSource } from "@loft/domain/Update";
import type { UpdateState } from "@loft/domain/UpdateState";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Failed } from "../site/launching.ts";
import type { BuildPlace } from "./brought.ts";

export interface OwnBuild {
  /** What it is called here, as no other one of its kind is. */
  readonly name: string;
  /** Whether it is only the app, which this server can show itself. */
  readonly isApp: boolean;
  readonly source: BuildSource;
  /** What it says it is; none for the app alone. */
  readonly version: string | null;
  /** All that change its database, by their names. */
  readonly migrations: ReadonlyArray<string>;
}

/** Builds of Loft that agents have made. */
export class OwnBuilds extends Context.Service<
  OwnBuilds,
  {
    /** Why it can't run here, if it can't: only a launcher can put another server in the place of this one. */
    readonly whyNot: (build: OwnBuild) => "Clustered" | "NotLaunched" | undefined;
    /** The one that a call has brought and that is still there, also by a server before this one. */
    readonly of: (place: BuildPlace) => Effect.Effect<OwnBuild | undefined>;
    /** Puts one among the versions. `unpack` has it in a new folder, or in one that is alone in that. */
    readonly bring: <E>(
      place: BuildPlace,
      what: string,
      unpack: (into: string) => Effect.Effect<void, E>,
    ) => Effect.Effect<OwnBuild, E | Rejected>;
    /** Whether it was started already: it runs, or did not get well. */
    readonly wasRun: (build: OwnBuild) => Effect.Effect<boolean>;
    readonly remove: (build: OwnBuild) => Effect.Effect<void>;
    /**
     * Has it take the place of this server, or of its app. Whoever asks again on the next one hears there that it runs, which is
     * nothing. If it does not get well, the answer is why.
     */
    readonly run: (build: OwnBuild) => Effect.Effect<typeof Failed.Type | undefined, Rejected>;
    /** The one that runs now. */
    readonly running: Effect.Effect<UpdateState["build"]>;
    /** Has the published version take its place, or its app that of the one that is shown. */
    readonly goBack: Effect.Effect<void>;
  }
>()("@loft/server/updates/OwnBuilds") {}
