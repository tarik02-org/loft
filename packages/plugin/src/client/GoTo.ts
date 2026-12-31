import type { CredentialRef } from "@loft/domain/Credential";
import type { Mention } from "@loft/domain/Mention";
import type { ProjectId } from "@loft/domain/Project";
import type { Fragment } from "@loft/domain/Reference";
import type { SettingsPageId } from "@loft/domain/SettingsPlace";
import type { ThreadId } from "@loft/domain/Thread";
import type { Zones } from "@loft/domain/Zones";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

import type { TabAddress } from "./Tab.ts";
import { useService } from "../host/services.ts";

/** Leads the person to another place in the app. Effects take it by `yield* GoTo`, and components by `useGoTo()`. */
export class GoTo extends Context.Service<
  GoTo,
  {
    readonly thread: (id: ThreadId) => Effect.Effect<void>;
    /** The thread at an exact place, with the words marked. */
    readonly reference: (place: Fragment) => Effect.Effect<void>;
    /** Its page, and something on it by the key of its row. */
    readonly project: (id: ProjectId, row?: string) => Effect.Effect<void>;
    /**
     * To a new thread, whose message speaks of something already. With the zones that it needs, or those of the login that
     * it is read with, it is begun in one of these.
     */
    readonly newThread: (mention: Mention, needs?: CredentialRef | Zones) => Effect.Effect<void>;
    /** Lets the person choose an open thread and adds the mention to its message without sending it. */
    readonly sendToThread: (mention: Mention, needs?: CredentialRef | Zones) => Effect.Effect<void>;
    readonly settings: (page: SettingsPageId) => Effect.Effect<void>;
    /** A tab as a page of its own, from where there is no project, such as the settings. Its kind has to have a `page`. */
    readonly page: (address: TabAddress) => Effect.Effect<void>;
  }
>()("@loft/plugin/client/GoTo") {}

export const useGoTo = (): GoTo["Service"] => useService(GoTo);
