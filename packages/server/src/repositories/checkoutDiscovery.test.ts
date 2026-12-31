import { ZoneId } from "@loft/domain/Zone";
import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EnvironmentId } from "@loft/domain/Environment";
import type { Environment } from "@loft/domain/Environment";
import { InstanceRef } from "@loft/domain/Equipment";
import { layersOf, resolve } from "@loft/domain/Settings";
import { projectOf } from "@loft/domain/testing/threads";
import { NO_ZONE } from "@loft/domain/Zones";
import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { makeFolderRows } from "../folders/FolderStoreTest.ts";
import { Projects } from "../projects/Projects.ts";
import { makeCheckoutDiscovery } from "./checkoutDiscovery.ts";
import { checkoutStoreTest } from "./CheckoutStoreTest.ts";

const environmentCalled = (name: string): Environment => ({
  id: EnvironmentId.make(name),
  name,
  target: { _tag: "Local" },
  zones: NO_ZONE,
});

it.effect("remembers the checkouts that an agent was in, in the main environment where a call names none", () =>
  Effect.gen(function* () {
    const rows = makeFolderRows();
    const [nimbus, cirrus] = [environmentCalled("nimbus"), environmentCalled("cirrus")];
    const own = projectOf("project", { settings: { mains: { env: InstanceRef.make("env/cirrus") } } });
    const layers = layersOf({}, undefined, [own]);
    const settings = resolve(layers);
    const { notice, noticed } = yield* makeCheckoutDiscovery((_environment, path) =>
      Effect.succeed(
        path.startsWith("/work/") ? { path: path.split("/").slice(0, 3).join("/"), remote: null } : undefined,
      ),
    ).pipe(
      Effect.provide(
        Layer.mergeAll(
          WithoutDatabase,
          checkoutStoreTest(rows),
          Layer.mock(Projects, {
            equipped: () =>
              Effect.succeed({
                own,
                parents: [],
                environments: [nimbus, cirrus],
                settings,
                layers,
                view: { zoneId: ZoneId.make("a-zone"), words: [], settings, attached: new Set() },
              }),
          }),
        ),
      ),
    );
    yield* notice(own.id, { at: undefined, paths: ["/work/site/src", "/tmp", "/work/api"] });
    yield* notice(own.id, { at: "nimbus", paths: ["/work/site"] });
    yield* notice(own.id, { at: "gone", paths: ["/work/docs"] });
    yield* noticed(own.id);
    expect(rows.seen.map(({ environmentId, path }) => `${environmentId} ${path}`)).toEqual([
      "cirrus /work/site",
      "cirrus /work/api",
      "nimbus /work/site",
    ]);
  }),
);
