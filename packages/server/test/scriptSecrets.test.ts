import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { scriptJournalTest } from "../src/scripts/ScriptJournalTest.ts";
import { scriptSecretsTest } from "../src/scripts/ScriptSecretsTest.ts";
import { ScriptGround } from "./support/contracts/scriptJournal.ts";
import { scriptSecretsContract } from "./support/contracts/scriptSecrets.ts";

let nth = 0;
const threads = new Set<ThreadId>();

scriptSecretsContract(
  Layer.mergeAll(
    scriptJournalTest(threads),
    scriptSecretsTest(),
    Layer.succeed(ScriptGround, {
      thread: Effect.sync(() => {
        nth += 1;
        const id = ThreadId.make(`thread-${nth}`);
        threads.add(id);
        return id;
      }),
    }),
  ),
);
