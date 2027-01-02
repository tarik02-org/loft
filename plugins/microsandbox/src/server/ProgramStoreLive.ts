import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";

import { ProgramStore, StoredProgram } from "./ProgramStore.ts";
import type { Most, Said } from "./ProgramStore.ts";

const asPrograms = rows(StoredProgram);

export const makeProgramStore = Effect.fn("makeProgramStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = sql`
    id::text, name, version, problem, ${millisOf(sql, "seen_at")} AS "seenAt", most_cpus AS "mostCpus", most_memory_mb AS "mostMemoryMb",
    most_disk_gb AS "mostDiskGb", together_awake AS "togetherAwake", together_cpus AS "togetherCpus", together_memory_mb AS "togetherMemoryMb",
    together_disk_gb AS "togetherDiskGb", memory_mb AS "memoryMb", keeps_room AS "keepsRoom", room_below_gb AS "roomBelowGb",
    room_until_gb AS "roomUntilGb"
  `;

  const all = asPrograms(sql`SELECT ${columns} FROM plugin_microsandbox.programs ORDER BY created_at`);

  const called = Effect.fn("ProgramStore.called")(function* (key: string, said: Said) {
    const [program] = yield* asPrograms(sql`
      UPDATE plugin_microsandbox.programs SET ${sql.update(said)}, seen_at = ${yield* now} WHERE key = ${key}
      RETURNING ${columns}
    `);
    return program;
  });

  const add = Effect.fn("ProgramStore.add")((key: string, { name, version, problem }: Said) =>
    Effect.flatMap(now, (time) =>
      sql`
        INSERT INTO plugin_microsandbox.programs (key, name, version, problem, created_at, seen_at)
        VALUES (${key}, ${name}, ${version}, ${problem}, ${time}, ${time})
        RETURNING ${columns}
      `.pipe(asPrograms, inserted),
    ),
  );

  const renew = Effect.fn("ProgramStore.renew")(function* (former: string, next: string) {
    const others = sql`SELECT 1 FROM plugin_microsandbox.programs WHERE key = ${next}`;
    yield* sql`
      UPDATE plugin_microsandbox.programs SET key = ${next} WHERE key = ${former} AND NOT EXISTS (${others})
    `;
    return (yield* others).length > 0;
  });

  const limit = Effect.fn("ProgramStore.limit")(function* (id: string, most: Most) {
    const [program] = yield* asPrograms(sql`
      UPDATE plugin_microsandbox.programs
      SET most_cpus = ${most.mostCpus}, most_memory_mb = ${most.mostMemoryMb}, most_disk_gb = ${most.mostDiskGb},
        together_awake = ${most.togetherAwake}, together_cpus = ${most.togetherCpus}, together_memory_mb = ${most.togetherMemoryMb},
        together_disk_gb = ${most.togetherDiskGb}, keeps_room = ${most.keepsRoom},
        room_below_gb = ${most.roomBelowGb}, room_until_gb = ${most.roomUntilGb}
      WHERE id = ${uuid(id)} RETURNING ${columns}
    `);
    return program;
  });

  const measured = Effect.fn("ProgramStore.measured")((id: string, memoryMb: number) =>
    Effect.asVoid(sql`UPDATE plugin_microsandbox.programs SET memory_mb = ${memoryMb} WHERE id = ${uuid(id)}`),
  );

  const left = Effect.fn("ProgramStore.left")(function* (id: string) {
    yield* sql`UPDATE plugin_microsandbox.programs SET seen_at = ${yield* now} WHERE id = ${uuid(id)}`;
  });

  const has = Effect.fn("ProgramStore.has")((id: string) =>
    Effect.map(sql`SELECT 1 FROM plugin_microsandbox.programs WHERE id = ${uuid(id)}`, (found) => found.length > 0),
  );

  const remove = Effect.fn("ProgramStore.remove")(function* (id: string) {
    yield* sql`DELETE FROM plugin_microsandbox.programs WHERE id = ${uuid(id)}`;
  });

  return ProgramStore.of({ all, called, add, renew, limit, measured, left, has, remove });
});

export const ProgramStoreLive = Layer.effect(ProgramStore, makeProgramStore());
