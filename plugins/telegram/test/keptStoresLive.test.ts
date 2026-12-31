// @module-tag database
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { BotStoreLive } from "../src/server/BotStoreLive.ts";
import { GroupStoreLive } from "../src/server/GroupStoreLive.ts";
import { MessageStoreLive } from "../src/server/MessageStoreLive.ts";
import { KeptGround, keptStoresContract } from "./keptStoresContract.ts";
import { newZone, TelegramTables } from "./telegramTables.ts";

const Stores = Layer.mergeAll(Layer.provide(BotStoreLive, NodeCrypto.layer), GroupStoreLive, MessageStoreLive);
const Ground = Layer.effect(
  KeptGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    zone: Effect.provideService(newZone, SqlClient.SqlClient, sql),
    now: Clock.currentTimeMillis,
  })),
);

keptStoresContract(Layer.provideMerge(Layer.merge(Stores, Ground), TelegramTables));
