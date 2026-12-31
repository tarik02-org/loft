import type { ProjectId } from "@loft/domain/Project";
import type { PortConnection } from "@loft/plugin/server/PortConnection";
import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import type * as Stream from "effect/Stream";

import type { ApertureProblem, Browser, BrowserId } from "../Browser.ts";
import type { Lead, Missed, PortRef, PortsHere } from "../Port.ts";
import type { Led } from "./routing.ts";
import type { NotConnected } from "./tunnel/socks.ts";

/** What an address leads to in a project. */
export interface Meant extends PortRef {
  /** The name of the environment. */
  readonly environment: string;
  readonly isListening: boolean;
  /** Whether browsers of the project may go there now. */
  readonly mayGo: boolean;
}

/** The ports of environments that browsers of a project may reach, and the addresses that stand for them. */
export class Ports extends Context.Service<
  Ports,
  {
    /** Those of each environment that the project has: what listens there, and what somebody has opened. */
    readonly ofProject: (id: ProjectId) => Effect.Effect<ReadonlyArray<PortsHere>>;
    readonly open: (ref: PortRef) => Effect.Effect<void, ApertureProblem>;
    /** With the addresses that stand for it. One that a command of the project listens on stays open by that. */
    readonly close: (ref: PortRef) => Effect.Effect<void>;
    /** Has an address stand for a port, which is open then. One that stood for another port does so no more. */
    readonly lead: (lead: Lead) => Effect.Effect<void, ApertureProblem>;
    readonly unlead: (address: Pick<Lead, "projectId" | "address">) => Effect.Effect<void>;
    readonly led: (id: ProjectId) => Effect.Effect<ReadonlyArray<Led>>;
    /** Where a page would come to by an address; nothing if that is no port of an environment. */
    readonly meant: (id: ProjectId, url: string) => Effect.Effect<Meant | undefined, ApertureProblem>;
    /** Connects a page of a browser to what it asks for, if it may go there: nothing else is reached. */
    readonly connect: (
      browser: Browser,
      host: string,
      port: number,
    ) => Effect.Effect<PortConnection, NotConnected, Scope.Scope>;
    /** What pages of a browser wanted in vain since then, in milliseconds since the epoch. */
    readonly missedSince: (id: BrowserId, at: number) => ReadonlyArray<Missed>;
    /** What pages wanted in vain. */
    readonly missed: Stream.Stream<Missed>;
  }
>()("@loft/plugin-aperture/server/Ports") {}
