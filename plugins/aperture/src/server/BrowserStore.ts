import type { Stored } from "@loft/database/Store";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import type * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";

import { BrowserId, ServerId } from "../Browser.ts";
import type { Browser } from "../Browser.ts";

/** A browser that nobody has any more: its project is gone, or nobody was told that it was made. */
export const Leftover = Schema.Struct({
  id: BrowserId,
  serverId: ServerId,
  sessionId: Schema.NullOr(Schema.String),
  /** Whether its session is to be deleted. */
  goes: Schema.Boolean,
});
export type Leftover = typeof Leftover.Type;

/** Browsers of projects. The one that was used last goes first, wherever there are several. */
export class BrowserStore extends Context.Service<
  BrowserStore,
  {
    readonly all: Stored<ReadonlyArray<Browser>>;
    readonly ofProject: (id: ProjectId) => Stored<ReadonlyArray<Browser>>;
    readonly get: (id: BrowserId) => Stored<Browser | undefined>;
    /** Those with the same session, which are of other projects. */
    readonly sharing: (browser: Pick<Browser, "id" | "sessionId">) => Stored<ReadonlyArray<Browser>>;
    /** Before Loft makes its session, so that none is lost. Nobody sees it until `made`. */
    readonly begin: (browser: Pick<Browser, "serverId" | "projectId" | "label">) => Stored<BrowserId>;
    readonly made: (id: BrowserId, sessionId: string) => Stored<void>;
    /** One with a session that was there. Attached once more, it is the same browser, with what it is called now. */
    readonly attach: (browser: Omit<Browser, "id" | "isMade">) => Stored<BrowserId>;
    readonly used: (id: BrowserId) => Stored<void>;
    readonly forget: (id: BrowserId) => Stored<void>;
    /** `unmadeFor` is how long the session of a new one may take to be made. */
    readonly leftovers: (unmadeFor: Duration.Duration) => Stored<ReadonlyArray<Leftover>>;
    /** Has a server hold the tunnel for so long from now, unless another one does. Says whether it does. */
    readonly holdTunnel: (id: BrowserId, by: string, lease: Duration.Duration) => Stored<boolean>;
    readonly letTunnelGo: (id: BrowserId, by: string) => Stored<void>;
  }
>()("@loft/plugin-aperture/server/BrowserStore") {}
