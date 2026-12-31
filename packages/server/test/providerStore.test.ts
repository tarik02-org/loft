import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { EnvironmentId } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { harnessStoreTest } from "../src/providers/HarnessStoreTest.ts";
import { makeProviderRows, providerStoreTest } from "../src/providers/ProviderStoreTest.ts";
import { HarnessGround, harnessStoreContract } from "./support/contracts/harnessStore.ts";
import { providerStoreContract } from "./support/contracts/providerStore.ts";

const rows = makeProviderRows();
const environments = new Set<EnvironmentId>();

providerStoreContract(Layer.merge(providerStoreTest(rows), WithoutDatabase));
harnessStoreContract(
  Layer.mergeAll(
    providerStoreTest(rows),
    harnessStoreTest({ harnesses: new Map(), environments, marks: rows.marks }),
    Layer.succeed(HarnessGround, {
      environment: Effect.sync(() => {
        const id = EnvironmentId.make(crypto.randomUUID());
        environments.add(id);
        return id;
      }),
    }),
  ),
);
