import type { ThreadId } from "@loft/domain/Thread";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Stream from "effect/Stream";

import type {
  Admission,
  ApertureProblem,
  Attach,
  Attachable,
  Browser,
  BrowserId,
  BrowserState,
  SeenBy,
  TabRef,
  Use,
} from "../Browser.ts";
import type { SessionRoutes } from "./session.ts";

export interface ReachOptions {
  readonly threadId?: ThreadId;
  /** Also one that somebody suspended. */
  readonly resume?: boolean;
  readonly onResume?: Effect.Effect<void> | undefined;
}

/** The sessions at Aperture that projects work with. Those that Loft made go with their project. */
export class Browsers extends Context.Service<
  Browsers,
  {
    readonly list: Effect.Effect<ReadonlyArray<Browser>>;
    /** The one that was used last first. */
    readonly ofProject: (id: ProjectId) => Effect.Effect<ReadonlyArray<Browser>>;
    readonly get: (id: BrowserId) => Effect.Effect<Browser, ApertureProblem>;
    readonly states: (
      id: ProjectId,
    ) => Effect.Effect<ReadonlyArray<{ readonly id: BrowserId; readonly state: BrowserState }>>;
    readonly attachable: (id: ProjectId) => Effect.Effect<ReadonlyArray<Attachable>, ApertureProblem>;
    /**
     * For an agent of a thread, on the main Aperture that the project has, or the one named. A person may use any that
     * is for the zone, and brings it in by that. Its pages go out as is usual in the project.
     */
    readonly create: (id: ProjectId, threadId?: ThreadId, on?: string) => Effect.Effect<Browser, ApertureProblem>;
    readonly attach: (wanted: Attach) => Effect.Effect<Browser, ApertureProblem>;
    /** Deletes a session that goes with its project, and only forgets any other. */
    readonly remove: (id: BrowserId) => Effect.Effect<void, ApertureProblem>;
    readonly suspend: (id: BrowserId) => Effect.Effect<void, ApertureProblem>;
    readonly resume: (id: BrowserId) => Effect.Effect<void, ApertureProblem>;
    /** Lets a page show it for some minutes. */
    readonly admit: (id: BrowserId) => Effect.Effect<Admission, ApertureProblem>;
    /** Its own routes, once it runs: one that sleeps is woken. */
    readonly reach: (browser: Browser, options?: ReachOptions) => Effect.Effect<SessionRoutes, ApertureProblem>;
    /** The same, if it runs now; otherwise nothing, and it sleeps on. */
    readonly awake: (browser: Browser) => Effect.Effect<SessionRoutes | null, ApertureProblem>;
    readonly seenBy: (browser: Browser) => Effect.Effect<SeenBy, ApertureProblem>;
    /** Notes that an agent works in it, as it begins to and once it is done, and tells of it after a pause. */
    readonly use: (browser: Browser, tab?: number, threadId?: ThreadId) => Effect.Effect<void>;
    readonly uses: Stream.Stream<Use>;
    /** The tabs in which agents have worked in the turns that go on: now, and whenever they are others. */
    readonly atWork: Stream.Stream<ReadonlyArray<TabRef>>;
  }
>()("@loft/plugin-aperture/server/Browsers") {}
