import { LoftRpcs } from "@loft/domain/LoftRpcs";
import type * as Rpc from "effect/rpc/Rpc";
import * as RpcGroup from "effect/rpc/RpcGroup";

type OfLoft = RpcGroup.Rpcs<typeof LoftRpcs>;

/**
 * The requests that an access with limits can make, and which of them only read. `act` is for a level that lets it into other threads. All others are closed to it, also
 * one that is added later: its requests are answered by `outside/rpcs.ts` alone, which has no more than these, and not
 * by what answers the app.
 *
 * Whoever opens one writes there what is out of reach, and says in `outsideRequests.test.ts` that it is open. Nothing
 * is opened that answers requests and approvals, reads or uses credentials, or changes settings or accesses.
 */
const OPEN_REQUESTS = {
  "changes.watch": "read",
  "projects.list": "read",
  "projects.some": "read",
  "references.find": "read",
  "references.read": "read",
  "search.find": "read",
  "search.inThread": "read",
  "threads.content": "read",
  "threads.events": "read",
  "threads.list": "read",
  "threads.some": "read",
  "threads.turns": "read",
  "threads.versions": "read",
  "threads.send": "act",
  // Whoever starts a thread has to say with which model.
  "providers.models": "act",
  "threads.start": "act",
  "threads.stop": "act",
} as const satisfies Partial<Record<OfLoft["_tag"], "read" | "act">>;

type OpenTag = keyof typeof OPEN_REQUESTS;
const isOpen = (rpc: OfLoft): rpc is Extract<OfLoft, { readonly _tag: OpenTag }> =>
  Object.hasOwn(OPEN_REQUESTS, rpc._tag);

/** What `LoftRpcs` has of them, so they are asked for and answered in the same form. */
export class OutsideRpcs extends RpcGroup.make(...[...LoftRpcs.requests.values()].filter(isOpen)) {}

export const openAs = (rpc: Pick<Rpc.Any, "_tag">): "read" | "act" | undefined =>
  isOpen(rpc as OfLoft) ? OPEN_REQUESTS[rpc._tag as OpenTag] : undefined;
