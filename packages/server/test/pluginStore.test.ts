import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { PluginStoreTest } from "../src/plugins/PluginStoreTest.ts";
import { PluginGround, pluginStoreContract } from "./support/contracts/pluginStore.ts";

pluginStoreContract(
  Layer.merge(PluginStoreTest, Layer.succeed(PluginGround, { pass: (hours) => TestClock.adjust(`${hours} hours`) })),
);
