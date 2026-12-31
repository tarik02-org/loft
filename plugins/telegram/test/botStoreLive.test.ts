// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { BotStore } from "../src/server/BotStore.ts";
import { BotStoreLive } from "../src/server/BotStoreLive.ts";
import { BotGround, botStoreContract } from "./botStoreContract.ts";
import { newZone, TelegramTables } from "./telegramTables.ts";

const Store = Layer.provide(BotStoreLive, NodeCrypto.layer);
const Ground = Layer.effect(
  BotGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: Effect.provideService(newZone, SqlClient.SqlClient, sql),
    another: Layer.build(Layer.fresh(Store)).pipe(
      Effect.map((context) => Context.get(context, BotStore)),
      Effect.provideService(SqlClient.SqlClient, sql),
    ),
  })),
);

botStoreContract(Layer.provideMerge(Layer.merge(Store, Ground), TelegramTables));
