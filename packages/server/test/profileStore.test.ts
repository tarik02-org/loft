import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { profileStoreTest } from "../src/profiles/ProfileStoreTest.ts";
import { profileStoreContract } from "./support/contracts/profileStore.ts";

profileStoreContract(Layer.empty, Effect.sync(profileStoreTest));
