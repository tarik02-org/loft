import * as Clock from "effect/Clock";
import * as Layer from "effect/Layer";

import { saidByHandTest } from "../src/access/SaidByHandTest.ts";
import { WorkGround, saidByHandContract } from "./support/contracts/saidByHand.ts";
import { makeWorkHere } from "./support/kits/workHere.ts";

const work = makeWorkHere();

saidByHandContract(
  Layer.merge(
    saidByHandTest(work.threads),
    Layer.succeed(WorkGround, {
      ...work,
      now: Clock.currentTimeMillis,
    }),
  ),
);
