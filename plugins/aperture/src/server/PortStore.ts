import type { Stored } from "@loft/database/Store";
import { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import * as Context from "effect/Context";
import * as Schema from "effect/Schema";

import type { PortRef } from "../Port.ts";

export const OpenPort = Schema.Struct({ environmentId: EnvironmentId, port: Schema.Int });
export type OpenPort = typeof OpenPort.Type;
/** An address that stands for a port. */
export const LedAddress = Schema.Struct({ address: Schema.String, ...OpenPort.fields });
export type LedAddress = typeof LedAddress.Type;

/** Ports that somebody has opened to the browsers of a project, and the addresses that stand for them. */
export class PortStore extends Context.Service<
  PortStore,
  {
    readonly openIn: (id: ProjectId) => Stored<ReadonlyArray<OpenPort>>;
    /** By their addresses. */
    readonly ledIn: (id: ProjectId) => Stored<ReadonlyArray<LedAddress>>;
    readonly open: (port: PortRef) => Stored<void>;
    /** No address stands for it any more. */
    readonly close: (port: PortRef) => Stored<void>;
    /** Has an address stand for a port, which is open then, and for no other one any more. */
    readonly lead: (port: PortRef, address: string) => Stored<void>;
    readonly unlead: (id: ProjectId, address: string) => Stored<void>;
  }
>()("@loft/plugin-aperture/server/PortStore") {}
