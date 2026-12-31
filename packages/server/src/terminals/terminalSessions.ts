import type { Environment } from "@loft/domain/Environment";
import type { TerminalId } from "@loft/domain/Terminal";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";

import type { RemoteTerminal } from "../environments/EnvironmentTerminals.ts";
import type { Size } from "./terminalScreen.ts";

/** A terminal that this server speaks with. */
interface Attached {
  readonly remote: RemoteTerminal;
  readonly on: Environment;
  /** What this server has handed on last. Its environment may answer with the one before for a moment longer. */
  readonly size?: Size;
}

type Reach =
  /** It is being reached, and may run already: what is typed meanwhile waits for it. */
  | { readonly _tag: "Arriving"; readonly over: Deferred.Deferred<void> }
  | ({ readonly _tag: "Attached" } & Attached)
  /** Not to be reached for now, or not followed here. */
  | { readonly _tag: "Away" };
const AWAY: Reach = { _tag: "Away" };

/** How far this server has come with each terminal: on its way there, attached, or away, however often that changes. */
export const makeTerminalSessions = () => {
  const reaches = new Map<TerminalId, Reach>();
  /** Those that this server ended, also while it was not attached: nobody wonders how their output ends. */
  const ended = new Set<TerminalId>();
  const reachOf = (id: TerminalId) => reaches.get(id) ?? AWAY;
  /** Whoever waited for it goes on. */
  const become = (id: TerminalId, next: Reach) => {
    const before = reachOf(id);
    if (next._tag === "Away") {
      reaches.delete(id);
    } else {
      reaches.set(id, next);
    }
    if (before._tag === "Arriving") {
      Deferred.doneUnsafe(before.over, Effect.void);
    }
  };

  return {
    /** Has whoever types from now on wait until it is reached. */
    expect: (id: TerminalId) =>
      Effect.sync(() => {
        if (reachOf(id)._tag === "Away") {
          become(id, { _tag: "Arriving", over: Deferred.makeUnsafe<void>() });
        }
      }),
    /** Until the scope closes. */
    attach: (id: TerminalId, attached: Attached) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          become(id, { _tag: "Attached", ...attached });
        }),
        () =>
          Effect.sync(() => {
            become(id, AWAY);
          }),
      ),
    /** Nobody is to wait for it any more. */
    giveUp: (id: TerminalId) =>
      Effect.sync(() => {
        if (reachOf(id)._tag === "Arriving") {
          become(id, AWAY);
        }
      }),
    /** Waits while it is being reached. */
    reached: (id: TerminalId) =>
      Effect.suspend(() => {
        const reach = reachOf(id);
        return reach._tag === "Arriving" ? Deferred.await(reach.over) : Effect.void;
      }),
    attached: (id: TerminalId): Attached | undefined => {
      const reach = reachOf(id);
      return reach._tag === "Attached" ? reach : undefined;
    },
    /** It was given a size, which is its own for as long as it is attached here. */
    resized: (id: TerminalId, size: Size) =>
      Effect.sync(() => {
        const reach = reachOf(id);
        if (reach._tag === "Attached") {
          reaches.set(id, { ...reach, size });
        }
      }),
    /** It is ended on purpose. */
    end: (id: TerminalId) =>
      Effect.sync(() => {
        ended.add(id);
      }),
    isEnded: (id: TerminalId) => ended.has(id),
    /** All of it is stored, and nobody asks any more. */
    forget: (id: TerminalId) =>
      Effect.sync(() => {
        ended.delete(id);
      }),
  };
};
