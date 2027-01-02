import { rows } from "@loft/database/Store";
import type { EnvironmentId } from "@loft/domain/Environment";
import type { ThreadId } from "@loft/domain/Thread";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import type { Begin } from "./Folders.ts";
import { Reminder, ToldBegin, ToldFolderStore } from "./ToldFolderStore.ts";

// None is left out as broken: the database itself refuses in each column what the schema would.
const asBegins = rows(ToldBegin);
const asReminders = rows(Reminder);

export const makeToldFolderStore = Effect.fn("makeToldFolderStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const begins = (condition: Statement.Fragment) =>
    sql`
      SELECT thread_id::text AS "threadId", environment_id::text AS "environmentId", path,
        is_of_project AS "isOfProject"
      FROM thread_begins WHERE ${condition}
    `.pipe(asBegins);
  const reminders = (condition: Statement.Fragment) =>
    sql`
      SELECT thread_id::text AS "threadId", environment_id::text AS "environmentId", path
      FROM folder_reminders WHERE ${condition} ORDER BY path
    `.pipe(asReminders);

  const add = (id: ThreadId, environmentId: EnvironmentId, from: Begin | undefined) => sql`
    INSERT INTO thread_begins (thread_id, environment_id, path, is_of_project)
    VALUES (${id}, ${environmentId}, ${from?.path ?? null}, ${from?.isOfProject ?? false})
  `;
  /** Also over what a call that runs beside it has written just now. */
  const put = (id: ThreadId, environmentId: EnvironmentId, from: Begin | undefined) => sql`
    ${add(id, environmentId, from)}
    ON CONFLICT (thread_id, environment_id) DO UPDATE SET path = excluded.path, is_of_project = excluded.is_of_project
  `;

  const allInStore = Effect.all({ begins: begins(sql`true`), reminders: reminders(sql`true`) });

  const beginInStore = Effect.fn("ToldFolderStore.begin")((id: ThreadId, environmentId: EnvironmentId) =>
    Effect.map(begins(sql`thread_id = ${id} AND environment_id = ${environmentId}`), ([begin]) => begin),
  );

  const addBegin = Effect.fn("ToldFolderStore.addBegin")(function* (
    id: ThreadId,
    environmentId: EnvironmentId,
    from: Begin | undefined,
  ) {
    const added = yield* sql`${add(id, environmentId, from)} ON CONFLICT DO NOTHING RETURNING thread_id`;
    return added.length > 0;
  });

  const putBegin = Effect.fn("ToldFolderStore.putBegin")(
    (id: ThreadId, environmentId: EnvironmentId, from: Begin | undefined) =>
      Effect.asVoid(put(id, environmentId, from)),
  );

  const replaceBegins = Effect.fn("ToldFolderStore.replaceBegins")(function* (
    id: ThreadId,
    all: ReadonlyMap<EnvironmentId, Begin | undefined>,
  ) {
    yield* sql`DELETE FROM thread_begins WHERE thread_id = ${id}`;
    for (const [environmentId, from] of all) {
      yield* put(id, environmentId, from);
    }
  });

  const remindersInStore = Effect.fn("ToldFolderStore.reminders")((id: ThreadId, environmentId: EnvironmentId) =>
    Effect.map(reminders(sql`thread_id = ${id} AND environment_id = ${environmentId}`), (found) =>
      found.map(({ path }) => path),
    ),
  );

  const addReminder = Effect.fn("ToldFolderStore.addReminder")(function* ({ threadId, environmentId, path }: Reminder) {
    const added = yield* sql`
      INSERT INTO folder_reminders (thread_id, environment_id, path) VALUES (${threadId}, ${environmentId}, ${path})
      ON CONFLICT DO NOTHING RETURNING path
    `;
    return added.length > 0;
  });

  return ToldFolderStore.of({
    all: allInStore,
    begin: beginInStore,
    addBegin,
    putBegin,
    replaceBegins,
    reminders: remindersInStore,
    addReminder,
  });
});

export const ToldFolderStoreLive = Layer.effect(ToldFolderStore, makeToldFolderStore());
