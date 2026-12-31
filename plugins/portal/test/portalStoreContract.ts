import { expect, layer } from "@effect/vitest";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ProjectId } from "@loft/domain/Project";
import { CraftId } from "@loft/plugin-crafts/contract/CraftId";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type * as Layer from "effect/Layer";

import { PortalId } from "../src/Portal.ts";
import { PortalStore } from "../src/server/PortalStore.ts";
import type { StoredPortal } from "../src/server/PortalStore.ts";

/** What portals lead to, wherever that is kept. */
export class PortalGround extends Context.Service<
  PortalGround,
  { readonly place: Effect.Effect<{ readonly projectId: ProjectId; readonly environmentId: EnvironmentId }> }
>()("@loft/plugin-portal/test/PortalGround") {}

const NOON = Date.UTC(2026, 0, 1, 12);
const HOUR = 3_600_000;

export const portalIn = Effect.fnUntraced(function* (more: Partial<StoredPortal> = {}) {
  const { projectId, environmentId } = yield* (yield* PortalGround).place;
  const id = PortalId.make(crypto.randomUUID());
  return {
    id,
    projectId,
    target: { _tag: "Port", environmentId, port: 5173 },
    name: "Tides",
    audience: "link",
    label: `tides-${id}`,
    sealed: new Uint8Array([1, 2, 3]),
    hash: "hash",
    until: null,
    ...more,
  } satisfies StoredPortal;
});

/** What `PortalStore` promises, whatever is behind it. */
export const portalStoreContract = <E>(store: Layer.Layer<PortalStore | PortalGround, E>) => {
  layer(store)("portals that are kept", (it) => {
    it.effect("has the domain that was said last, or none", () =>
      Effect.gen(function* () {
        const { domain, setDomain } = yield* PortalStore;
        const first = yield* domain;
        yield* setDomain("pages.example.com");
        yield* setDomain("other.example.com");
        const last = yield* domain;
        yield* setDomain(null);
        expect([first, last, yield* domain]).toEqual([null, "other.example.com", null]);
      }),
    );

    it.effect("finds one by its label, and gives it back as it was", () =>
      Effect.gen(function* () {
        const { add, get, labelled, remove } = yield* PortalStore;
        const portal = yield* portalIn({ until: NOON + HOUR });
        yield* add(portal, NOON);
        expect([yield* labelled(portal.label), yield* get(portal.id)]).toEqual([portal, portal]);
        yield* remove(portal.id);
        expect([yield* labelled(portal.label), yield* get("not an ID")]).toEqual([undefined, undefined]);
      }),
    );

    it.effect("keeps one that leads to a craft, whatever is known of that", () =>
      Effect.gen(function* () {
        const { add, all, labelled } = yield* PortalStore;
        const target = { _tag: "Craft", craftId: CraftId.make(crypto.randomUUID()) } as const;
        const portal = { ...(yield* portalIn()), target };
        yield* add(portal, NOON);
        expect(yield* labelled(portal.label)).toEqual(portal);
        expect((yield* all).find(({ id }) => id === portal.id)?.target).toEqual(target);
      }),
    );

    it.effect("forgets those that are over as another one is opened, and none that is not", () =>
      Effect.gen(function* () {
        const { add, get } = yield* PortalStore;
        const [over, open, lasting] = [
          yield* portalIn({ until: NOON }),
          yield* portalIn({ until: NOON + 1 }),
          yield* portalIn(),
        ];
        yield* Effect.forEach([over, open, lasting], (portal) => add(portal, NOON - HOUR));
        yield* add(yield* portalIn(), NOON);
        const left = yield* Effect.forEach([over, open, lasting], ({ id }) => get(id));
        expect(left.map((portal) => portal?.id)).toEqual([undefined, open.id, lasting.id]);
      }),
    );

    it.effect("lets a word in once, also for two at the same moment, and only at its portal and in its time", () =>
      Effect.gen(function* () {
        const { add, give, take } = yield* PortalStore;
        const [portal, other] = [yield* portalIn(), yield* portalIn()];
        yield* add(portal, NOON);
        yield* add(other, NOON);
        const word = (hash: string) => ({ hash: `${hash} ${portal.id}`, portalId: portal.id, until: NOON + 1000 });
        yield* give(word("one"), NOON);
        yield* give(word("late"), NOON);
        expect(yield* take({ ...word("one"), portalId: other.id }, NOON)).toBe(false);
        const both = yield* Effect.all([take(word("one"), NOON), take(word("one"), NOON)], { concurrency: 2 });
        expect(both.filter(Boolean)).toHaveLength(1);
        expect(yield* take(word("late"), NOON + 1000)).toBe(false);
      }),
    );
  });
};
