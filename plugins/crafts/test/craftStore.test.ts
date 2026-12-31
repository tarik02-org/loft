import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CraftStoreTest } from "../src/server/CraftStoreTest.ts";
import { CraftGround, craftStoreContract } from "./craftStoreContract.ts";

const Ground = Layer.succeed(CraftGround, { project: Effect.sync(() => ProjectId.make(crypto.randomUUID())) });

craftStoreContract(Layer.merge(CraftStoreTest, Ground));
