// @module-tag database
import { CallId } from "@loft/domain/CallId";
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ScriptJournal } from "../src/scripts/ScriptJournal.ts";
import { ScriptJournalLive } from "../src/scripts/ScriptJournalLive.ts";
import { START, ScriptGround, madeCall, scriptJournalContract } from "./support/contracts/scriptJournal.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { threadRow } from "./support/loft/threadRow.ts";

const Ground = Layer.effect(
  ScriptGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({ thread: threadRow(sql) })),
);
const Journal = Layer.provideMerge(Layer.merge(ScriptJournalLive, Ground), MigratedDatabase);

scriptJournalContract(Journal);

layer(Journal)("the tables of scripts", (it) => {
  it.effect("lose a script with its thread", () =>
    Effect.gen(function* () {
      const journal = yield* ScriptJournal;
      const id = { threadId: yield* (yield* ScriptGround).thread, callId: CallId.make("call") };
      yield* journal.open(id, START);
      yield* journal.made(id, [madeCall(1)]);
      const sql = yield* SqlClient.SqlClient;
      yield* sql`DELETE FROM threads WHERE id = ${id.threadId}`;
      expect(yield* journal.find(id)).toBeUndefined();
    }),
  );
});
