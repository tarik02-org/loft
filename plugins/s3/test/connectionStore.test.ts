import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ConnectionStoreTest } from "../src/server/ConnectionStoreTest.ts";
import { ConnectionGround, connectionStoreContract } from "./connectionStoreContract.ts";

const Ground = Layer.succeed(ConnectionGround, { zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())) });
connectionStoreContract(Layer.merge(ConnectionStoreTest, Ground));
