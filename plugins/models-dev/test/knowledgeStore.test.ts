import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { knowledgeStoreTest, makeKnowledgeRows } from "../src/server/KnowledgeStoreTest.ts";
import { knowledgeStoreContract } from "./knowledgeStoreContract.ts";

knowledgeStoreContract(
  knowledgeStoreTest(makeKnowledgeRows()).pipe(
    Layer.provideMerge(Layer.effectDiscard(TestClock.setTime(Date.parse("2027-01-01")).pipe(Effect.asVoid))),
  ),
);
