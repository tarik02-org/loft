import type { CallId } from "@loft/domain/CallId";
import type { ProjectId } from "@loft/domain/Project";
import type { NotFound, Rejected } from "@loft/domain/error";
import type * as Thread from "@loft/domain/Thread";
import type { HookAddress } from "@loft/plugin/server/Hook";
import type { Standing } from "@loft/plugin/server/Standing";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { Automation, AutomationGone, AutomationId, Comes, Run, SaveAutomation } from "../Automation.ts";

/** Under which name requests come, with a key after it: `/api/hooks/run/<key>`. It is in addresses that people gave out. */
export const HOOK = "run";

/** Messages that agents get without a person: at a time, or when somebody asks over HTTP. */
export class Automations extends Context.Service<
  Automations,
  {
    /** The newest first. */
    readonly list: Effect.Effect<ReadonlyArray<Automation>>;
    readonly create: (
      input: SaveAutomation,
      /** Whose word it is. */
      standing: Standing,
      options?: {
        /** The agent's call that makes it. The same one gets the same automation. */
        readonly by?: { readonly threadId: Thread.ThreadId; readonly callId: CallId };
        readonly newId?: string | undefined;
      },
    ) => Effect.Effect<Automation, NotFound | Rejected>;
    /**
     * What is changed counts from now on. Its next time stays if the trigger does, and is found anew otherwise. With the
     * same `newId` a new project is the same one.
     */
    readonly save: (
      id: AutomationId,
      input: SaveAutomation,
      standing: Standing,
      newId?: string,
    ) => Effect.Effect<Automation, AutomationGone | NotFound | Rejected>;
    /** Turns it on or off. One that is turned on runs at its next time from now on. */
    readonly turn: (id: AutomationId, isOn: boolean) => Effect.Effect<Automation, AutomationGone | NotFound | Rejected>;
    readonly remove: (id: AutomationId) => Effect.Effect<void>;
    /** Whose word stands behind it. */
    readonly standingOf: (id: AutomationId) => Effect.Effect<Standing>;
    /** Runs it beside its times, also one that is off. With the same `newId` it is the same run. */
    readonly runNow: (id: AutomationId, newId?: string) => Effect.Effect<Run, AutomationGone>;
    /** How many things a source finds there now, for threads of the project. */
    readonly count: (wanted: Pick<Comes, "source" | "wanted">, projectId: ProjectId) => Effect.Effect<number, Rejected>;
    /** The latest, the newest first. */
    readonly runs: (id: AutomationId) => Effect.Effect<ReadonlyArray<Run>>;
    /** Runs what is due for as long as it goes on. */
    readonly work: Effect.Effect<never>;
    /** What there is at the address with this key. */
    readonly at: (key: string) => Effect.Effect<HookAddress | undefined>;
  }
>()("@loft/plugin-automation/Automations") {}
