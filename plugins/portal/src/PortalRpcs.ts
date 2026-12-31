import { made } from "@loft/domain/newId";
import { ProjectId } from "@loft/domain/Project";
import type { SentAgain } from "@loft/domain/sentAgain";
import * as Schema from "effect/Schema";
import * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

import { OpenPortal, Portal, PortalId, PortalProblem, PortsThere } from "./Portal.ts";

/** What the app asks. */
export class PortalRpcs extends RpcGroup.make(
  /** Below which portals are; `null` without one. */
  Rpc.make("domain", { success: Schema.NullOr(Schema.String) }),
  Rpc.make("setDomain", { payload: { domain: Schema.NullOr(Schema.String) }, error: PortalProblem }),
  /** What is in the way of the domain, if anything is. */
  Rpc.make("checkDomain", { success: Schema.NullOr(Schema.String), error: PortalProblem }),
  /** Those that are open, the last one first. */
  Rpc.make("portals", { success: Schema.Array(Portal) }),
  Rpc.make("openPortal", { payload: { ...made, ...OpenPortal.fields }, success: Portal, error: PortalProblem }),
  Rpc.make("closePortal", { payload: { id: PortalId } }),
  /** What a portal could lead to. */
  Rpc.make("listening", { payload: { projectId: ProjectId }, success: Schema.Array(PortsThere) }),
  /** The address that lets the person into a portal once, and leads to `path` there. */
  Rpc.make("enter", {
    payload: { label: Schema.String, path: Schema.String },
    success: Schema.String,
    error: PortalProblem,
  }),
) {}

/** Why it does no harm to send each once more. */
export const SENT_AGAIN = {
  domain: "read",
  setDomain: "same",
  checkDomain: "read",
  portals: "read",
  openPortal: "once",
  closePortal: "gone",
  listening: "read",
  // A word that nobody heard is good for nothing after a minute.
  enter: "same",
} as const satisfies Record<string, SentAgain>;
