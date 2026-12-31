import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { scriptJournalTest } from "../src/scripts/ScriptJournalTest.ts";
import { ScriptGround, scriptJournalContract } from "./support/contracts/scriptJournal.ts";

const threads = new Set<ThreadId>();

scriptJournalContract(
  Layer.merge(
    scriptJournalTest(threads),
    Layer.succeed(ScriptGround, {
      thread: Effect.sync(() => {
        const id = ThreadId.make(crypto.randomUUID());
        threads.add(id);
        return id;
      }),
    }),
  ),
);
