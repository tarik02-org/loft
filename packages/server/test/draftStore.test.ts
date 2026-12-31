import * as Duration from "effect/Duration";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { DraftStoreTest } from "../src/drafts/DraftStoreTest.ts";
import { DraftGround, draftStoreContract } from "./support/contracts/draftStore.ts";

draftStoreContract(
  Layer.merge(
    DraftStoreTest,
    Layer.succeed(DraftGround, { daysLater: (days) => TestClock.adjust(Duration.days(days)) }),
  ),
);
