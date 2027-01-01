import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { makeDraftStoreTest } from "../src/drafts/DraftStoreTest.ts";
import { DraftGround, draftStoreContract } from "./support/contracts/draftStore.ts";

draftStoreContract(
  Layer.succeed(DraftGround, { daysLater: (days) => TestClock.adjust(Duration.days(days)) }),
  Effect.sync(makeDraftStoreTest),
);
