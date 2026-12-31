import { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { botStoreTest } from "../src/server/BotStoreTest.ts";
import { groupStoreTest } from "../src/server/GroupStoreTest.ts";
import { messageStoreTest } from "../src/server/MessageStoreTest.ts";
import { KeptGround, keptStoresContract } from "./keptStoresContract.ts";

const ZONE = ZoneId.make(crypto.randomUUID());
const tables = { bots: new Map(), zones: new Set([ZONE]), messages: new Map(), groups: new Map() };

keptStoresContract(
  Layer.mergeAll(
    botStoreTest(tables),
    groupStoreTest(tables),
    messageStoreTest(tables),
    Layer.succeed(KeptGround, { zone: Effect.succeed(ZONE), now: Clock.currentTimeMillis }),
  ),
);
