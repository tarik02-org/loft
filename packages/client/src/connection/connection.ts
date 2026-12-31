import { useFork } from "@loft/plugin/client/effects";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import { useState } from "react";
import { createStore, useStore } from "zustand";

import { here } from "#/connection/place.ts";

// Whether the server can be reached, as the one WebSocket of `rpc.ts` finds out.

interface Connection {
  readonly isConnected: boolean;
  /** Whether there is a network, as long as nobody knows better. */
  readonly isOnline: boolean;
  /** Whether there was a connection before. Until then one may just be on its way. */
  readonly hadOne: boolean;
  /** Whether the app was opened with what was last read on this device, and has heard nothing of the server yet. */
  readonly isFromLast: boolean;
  /**
   * Whether what waits for an answer, and which threads work, is as this device had it, and the server has not said yet
   * how it is now. What is so by then may be read, and nobody is to act on it.
   */
  readonly isUnsure: boolean;
}
export const connection = createStore<Connection>(() => ({
  isConnected: false,
  isOnline: true,
  hadOne: false,
  isFromLast: false,
  isUnsure: false,
}));

export const useIsUnsure = (): boolean => useStore(connection, ({ isUnsure }) => isUnsure);

/** Whether what was last read is all that can be shown now. */
export const isAwayNow = (): boolean => {
  const { isConnected, hadOne, isFromLast } = connection.getState();
  return !isConnected && (hadOne || isFromLast);
};

/** A server that starts again, or a network that changes, is back before anybody has to know. */
export const PATIENCE = Duration.seconds(3);

/** Whether there has been no connection for longer than it takes to make one. */
export function useIsAway(): boolean {
  const connected = useStore(connection, ({ isConnected }) => isConnected);
  const [isLate, setIsLate] = useState(false);
  useFork(
    () =>
      connected
        ? undefined
        : Effect.acquireRelease(
            Effect.sync(() => {
              setIsLate(true);
            }),
            () =>
              Effect.sync(() => {
                setIsLate(false);
              }),
          ).pipe(Effect.delay(PATIENCE)),
    [connected],
  );
  return !connected && isLate;
}

/** Has it known whether there is a network, for as long as the scope is there. */
export const followNetwork = Effect.acquireRelease(
  Effect.map(here, (place) =>
    place.followNetwork((isOnline) => {
      connection.setState({ isOnline });
    }),
  ),
  (stop) => Effect.sync(stop),
);

/** Whoever has an answer of the server has a network: browsers may say otherwise in one without the internet. */
export const noteAnswer = (): void => {
  connection.setState({ isOnline: true });
};

/** Why the server cannot be reached, as far as anybody knows here. */
export const useAwayKind = (): "offline" | "unreachable" =>
  useStore(connection, ({ isOnline }) => (isOnline ? "unreachable" : "offline"));
