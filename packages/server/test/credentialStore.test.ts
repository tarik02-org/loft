import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { credentialStoreTest } from "../src/credentials/CredentialStoreTest.ts";
import { CredentialGround, credentialStoreContract } from "./support/contracts/credentialStore.ts";

const zones = new Set<ZoneId>();

credentialStoreContract(
  Layer.merge(
    credentialStoreTest(zones),
    Layer.succeed(CredentialGround, {
      zone: Effect.sync(() => {
        const id = ZoneId.make(crypto.randomUUID());
        zones.add(id);
        return id;
      }),
      thread: Effect.sync(() => ThreadId.make(crypto.randomUUID())),
      project: Effect.sync(() => ProjectId.make(crypto.randomUUID())),
      endTurn: () => TestClock.adjust("61 seconds"),
      endPrevious: () => TestClock.adjust("30 days"),
    }),
  ),
);
