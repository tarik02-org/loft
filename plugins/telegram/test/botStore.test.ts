import { ZoneId } from "@loft/domain/Zone";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { BotStore } from "../src/server/BotStore.ts";
import { botStoreTest } from "../src/server/BotStoreTest.ts";
import { BotGround, botStoreContract } from "./botStoreContract.ts";

const zones = new Set<ZoneId>();
const tables = { bots: new Map(), zones };

botStoreContract(
  Layer.merge(
    botStoreTest(tables),
    Layer.succeed(BotGround, {
      zone: Effect.sync(() => {
        const id = ZoneId.make(crypto.randomUUID());
        zones.add(id);
        return id;
      }),
      another: Effect.map(Layer.build(botStoreTest(tables)), (context) => Context.get(context, BotStore)),
    }),
  ),
);
