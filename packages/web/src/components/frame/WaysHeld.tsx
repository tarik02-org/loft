import { unsavedHere } from "@loft/client/unsaved/unsaved";
import { useRouter } from "@tanstack/react-router";
import { useEffect } from "react";
import { useStore } from "zustand";

/** What an address leads to: a place in a thread is no other page. */
const pageAt = ({ pathname, search }: { readonly pathname: string; readonly search: string }): string => {
  const params = new URLSearchParams(search);
  params.delete("at");
  return `${pathname}?${params.toString()}`;
};

/**
 * Has the person asked before a link leads them away from what they have typed. Back and Forward are held in
 * `wayBack.ts`, as the browser has gone by the time that one hears of them.
 */
export function WaysHeld() {
  const { history } = useRouter();
  // Only while there is something: the router goes later, once anybody may hold it.
  const isHeld = useStore(unsavedHere.store, (state) => state.isHeld);
  useEffect(
    () =>
      isHeld
        ? history.block({
            enableBeforeUnload: false,
            blockerFn: ({ currentLocation, nextLocation, action }) => {
              if ((action !== "PUSH" && action !== "REPLACE") || pageAt(currentLocation) === pageAt(nextLocation)) {
                return Promise.resolve(false);
              }
              const { promise, resolve } = Promise.withResolvers<boolean>();
              unsavedHere.leave({
                go: () => {
                  resolve(false);
                },
                stay: () => {
                  resolve(true);
                },
              });
              return promise;
            },
          })
        : undefined,
    [history, isHeld],
  );
  return null;
}
