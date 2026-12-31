import { EnvironmentId } from "@loft/domain/Environment";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import { onlyIn } from "@loft/domain/Zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { nothingAround, projectStoreTest } from "../src/projects/ProjectStoreTest.ts";
import { ProjectGround, projectStoreContract } from "./support/contracts/projectStore.ts";

projectStoreContract(
  Layer.unwrap(
    Effect.sync(() => {
      const around = nothingAround();
      const environment = (zoneIds: ReadonlyArray<ZoneId>) => {
        const id = EnvironmentId.make(crypto.randomUUID());
        const made = { id, name: `env-${id}`, zones: onlyIn(...zoneIds) };
        around.environments = [...around.environments, made];
        return made;
      };
      const ground = Layer.succeed(ProjectGround, {
        zone: Effect.sync(() => {
          const id = ZoneId.make(crypto.randomUUID());
          around.zones = [...around.zones, id];
          return id;
        }),
        environment: (...zoneIds) => Effect.sync(() => environment(zoneIds)),
        sandbox: (projectId, ...zoneIds) =>
          Effect.sync(() => {
            const made = environment(zoneIds);
            around.sandboxes = [...around.sandboxes, { environmentId: made.id, projectId }];
            return made;
          }),
        pass: (hours) => TestClock.adjust(`${hours} hours`),
        thread: (projectId, { title = "Thread", parentId = null, startedBy = null, isWorking = false } = {}) =>
          Effect.sync(() => {
            const id = ThreadId.make(crypto.randomUUID());
            around.threads = [...around.threads, { id, projectId, title, parentId, startedBy, isBusy: isWorking }];
            return id;
          }),
      });
      return Layer.merge(projectStoreTest(around), ground);
    }),
  ),
);
