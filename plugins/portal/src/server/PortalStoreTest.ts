import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { isOver } from "../Portal.ts";
import type { PortalId } from "../Portal.ts";
import { PortalStore } from "./PortalStore.ts";
import type { StoredPortal, Word } from "./PortalStore.ts";

const forgetOver = <Key>(all: Map<Key, Pick<StoredPortal, "until">>, now: number) => {
  for (const [key] of [...all].filter(([, one]) => isOver(one, now))) {
    all.delete(key);
  }
};

/** `PortalStore` in memory. What goes with a project or an environment is only in `portalStoreLive.test.ts`. */
export const PortalStoreTest = Layer.effect(
  PortalStore,
  Effect.sync(() => {
    let domain: string | null = null;
    const portals = new Map<PortalId, StoredPortal>();
    const words = new Map<string, Word>();
    const found = (isIt: (portal: StoredPortal) => boolean) => Effect.sync(() => [...portals.values()].find(isIt));
    return PortalStore.of({
      domain: Effect.sync(() => domain),
      setDomain: (name) =>
        Effect.sync(() => {
          domain = name;
        }),
      all: Effect.sync(() => [...portals.values()].toReversed()),
      get: (id) => found((portal) => portal.id === id),
      labelled: (label) => found((portal) => portal.label === label),
      add: (portal, now) =>
        Effect.suspend(() => {
          forgetOver(portals, now);
          if (portals.has(portal.id) || [...portals.values()].some(({ label }) => label === portal.label)) {
            return Effect.die(new Error("There is such a portal already"));
          }
          portals.set(portal.id, portal);
          return Effect.void;
        }),
      remove: (id) =>
        Effect.sync(() => {
          portals.delete(id);
          for (const { hash } of [...words.values()].filter(({ portalId }) => portalId === id)) {
            words.delete(hash);
          }
        }),
      give: (word, now) =>
        Effect.sync(() => {
          forgetOver(words, now);
          words.set(word.hash, word);
        }),
      take: ({ hash, portalId }, now) =>
        Effect.sync(() => {
          const word = words.get(hash);
          return word !== undefined && word.portalId === portalId && !isOver(word, now) && words.delete(hash);
        }),
    });
  }),
);
