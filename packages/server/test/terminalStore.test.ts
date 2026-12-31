import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";

import { makeTerminalRows, terminalStoreTest } from "../src/terminals/TerminalStoreTest.ts";
import { TerminalGround, terminalStoreContract } from "./support/contracts/terminalStore.ts";

const rows = makeTerminalRows();

terminalStoreContract(
  Layer.merge(
    terminalStoreTest(rows),
    Layer.succeed(TerminalGround, {
      environment: Effect.sync(() => EnvironmentId.make(crypto.randomUUID())),
      thread: (title) =>
        Effect.sync(() => {
          const id = ThreadId.make(crypto.randomUUID());
          rows.titles.set(id, title);
          return { id, projectId: ProjectId.make(crypto.randomUUID()) };
        }),
      passes: (time) => TestClock.adjust(time),
    }),
  ),
);
