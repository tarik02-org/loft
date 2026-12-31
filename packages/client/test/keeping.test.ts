import * as KeyValueStore from "effect/persistence/KeyValueStore";

import { keepingContract } from "#/testing/keepingContract.ts";

keepingContract(KeyValueStore.layerMemory);
