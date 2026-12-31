import type * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { useStore } from "zustand";
import { createStore } from "zustand/vanilla";
import type { StoreApi } from "zustand/vanilla";

import { Others } from "../Others.ts";

/** What another plugin gives, as components know it. */
export type Given<Service> = Pick<
  StoreApi<{ readonly now: Service | undefined }>,
  "getInitialState" | "getState" | "subscribe"
>;

/** Keeps for components what another plugin gives under a tag, for as long as this one runs: `useGiven` reads it. */
export const givenBy = Effect.fnUntraced(function* <Id, Service>(tag: Context.Key<Id, Service>) {
  const store = createStore<{ readonly now: Service | undefined }>(() => ({ now: undefined }));
  yield* (yield* Others).follow(tag, (service) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        store.setState({ now: service });
      }),
      () =>
        Effect.sync(() => {
          store.setState({ now: undefined });
        }),
    ),
  );
  const given: Given<Service> = store;
  return given;
});

/** Nothing while no plugin gives it: say so where a person would ask for it. */
export const useGiven = <Service>(given: Given<Service>): Service | undefined => useStore(given).now;
