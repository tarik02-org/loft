import { EnvironmentId } from "@loft/domain/Environment";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import {
  computerStoreTest,
  makeComputerRows,
  ticketStoreTest,
  withoutEnvironment,
} from "../src/environments/ComputerStoreTest.ts";
import { ComputerGround, computerStoresContract } from "./support/contracts/computerStores.ts";

const rows = makeComputerRows();
const close = (id: ThreadId) =>
  Effect.sync(() => {
    rows.openThreads.delete(id);
  });
const Ground = Layer.succeed(ComputerGround, {
  environment: Effect.sync(() => EnvironmentId.make(crypto.randomUUID())),
  remove: (id) => Effect.sync(() => withoutEnvironment(rows, id)),
  thread: Effect.sync(() => {
    const id = ThreadId.make(crypto.randomUUID());
    rows.openThreads.add(id);
    return id;
  }),
  close,
  drop: close,
});

computerStoresContract(Layer.mergeAll(computerStoreTest(rows), ticketStoreTest(rows), Ground));
