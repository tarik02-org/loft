import { ThreadId } from "@loft/domain/Thread";
import { ZoneId } from "@loft/domain/Zone";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { contactStoreTest, Meeting } from "../src/server/ContactStoreTest.ts";
import { ContactGround, contactStoreContract } from "./contactStoreContract.ts";

const zoneOf = new Map<ThreadId, ZoneId>();
const Ground = Layer.effect(
  ContactGround,
  Effect.map(Meeting, ({ meet }) => ({
    meet,
    zone: Effect.sync(() => ZoneId.make(crypto.randomUUID())),
    thread: (zoneId) =>
      Effect.sync(() => {
        const id = ThreadId.make(crypto.randomUUID());
        zoneOf.set(id, zoneId);
        return id;
      }),
    pass: (days) => TestClock.adjust(`${days} days`),
  })),
);

contactStoreContract(Layer.provideMerge(Ground, contactStoreTest(zoneOf)));
