// @module-tag database
import { rows, uuid } from "@loft/database/Store";
import { inserted, query } from "@loft/database/statements";
import { now } from "@loft/database/time";
import { ProjectId } from "@loft/domain/Project";
import { expect, layer } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { WorkspaceFiles } from "../src/files/WorkspaceFiles.ts";
import { makeWorkspaceFiles } from "../src/files/WorkspaceFilesLive.ts";
import { WorkspaceFileStore } from "../src/files/WorkspaceFileStore.ts";
import { WorkspaceFileStoreLive } from "../src/files/WorkspaceFileStoreLive.ts";
import { Shell } from "../src/shell/Shell.ts";
import { WorkspaceGround, workspaceFileStoreContract } from "./support/contracts/workspaceFileStore.ts";
import { makeBeside, workspaceOver } from "./support/kits/workspaceHere.ts";
import { MigratedDatabase } from "./support/loft/migratedDatabase.ts";
import { utf8 } from "./support/plain.ts";

const asProjects = rows(Schema.Struct({ id: ProjectId }));
const Ground = Layer.effect(
  WorkspaceGround,
  Effect.map(SqlClient.SqlClient, (sql) => ({
    project: Effect.flatMap(now, (time) =>
      sql`INSERT INTO projects (zone_id, created_at, touched_at) SELECT id, ${time}, ${time} FROM zones WHERE is_usual RETURNING id::text`.pipe(
        asProjects,
        inserted,
        Effect.map(({ id }) => id),
        query,
      ),
    ),
  })),
);
const Stored = Layer.merge(WorkspaceFileStoreLive, Ground).pipe(Layer.provideMerge(MigratedDatabase));
workspaceFileStoreContract(Stored);

const project = Effect.flatMap(WorkspaceGround, (ground) => ground.project);
const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
const dies = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.exit(effect), (exit) => Exit.isFailure(exit) && Cause.hasDies(exit.cause));

layer(Layer.provideMerge(workspaceOver(makeBeside()), Stored), {
  excludeTestServices: true,
  timeout: "1 minute",
})("the files of projects in a database", (it) => {
  it.effect("are not lost when several write at the same time", () =>
    Effect.gen(function* () {
      const [files, shell, projectId] = [yield* WorkspaceFiles, yield* Shell, yield* project];
      const ended = yield* Effect.forEach(
        Array.from({ length: 8 }, (_, index) => index),
        (index) =>
          shell.run({
            projectId,
            command: `for i in 1 2 3 4 5; do echo ${index}-$i >> log; done; mkdir lock 2>/dev/null && echo got`,
            timeout: Duration.seconds(20),
            env: {},
          }),
        { concurrency: "unbounded" },
      );
      const lines = text(yield* files.read(projectId, "/workspace/log"))
        .trim()
        .split("\n");
      expect([lines.length, new Set(lines).size]).toEqual([40, 40]);
      expect(ended.filter(({ output }) => output === "got\n")).toHaveLength(1);
    }),
  );

  it.effect("open in another server too where the first write of a project was undone", () =>
    Effect.gen(function* () {
      const [files, sql, projectId] = [yield* WorkspaceFiles, yield* SqlClient.SqlClient, yield* project];
      // As when two are in each other's way: all of it is undone, also the key that was made for it.
      yield* files
        .write(projectId, "/workspace/a", utf8("first"))
        .pipe(Effect.andThen(Effect.fail("undone")), sql.withTransaction, Effect.exit);
      yield* files.write(projectId, "/workspace/a", utf8("second"));
      const other = yield* makeWorkspaceFiles();
      expect(text(yield* other.read(projectId, "/workspace/a"))).toBe("second");
    }),
  );

  it.effect("go with their project, and so does its key", () =>
    Effect.gen(function* () {
      const [files, store, sql] = [yield* WorkspaceFiles, yield* WorkspaceFileStore, yield* SqlClient.SqlClient];
      const projectId = yield* project;
      yield* files.write(projectId, "/workspace/a", utf8("kept"));
      yield* sql`DELETE FROM projects WHERE id = ${uuid(projectId)}`;
      expect([yield* store.of(projectId), yield* store.key(projectId)]).toEqual([[], undefined]);
    }),
  );

  it.effect("are not taken for a free path where one cannot be read", () =>
    Effect.gen(function* () {
      const [files, store, sql] = [yield* WorkspaceFiles, yield* WorkspaceFileStore, yield* SqlClient.SqlClient];
      const projectId = yield* project;
      yield* files.write(projectId, "/workspace/a", utf8("kept"));
      yield* sql`UPDATE workspace_files SET modified_at = 'infinity' WHERE project_id = ${uuid(projectId)}`;
      expect([
        yield* dies(files.write(projectId, "/workspace/a", utf8("other"))),
        yield* dies(files.move(projectId, "/workspace/a", "/workspace/b")),
        yield* dies(store.all),
      ]).toEqual([true, true, true]);
      yield* sql`UPDATE workspace_files SET modified_at = ${yield* now} WHERE project_id = ${uuid(projectId)}`;
      expect(text(yield* files.read(projectId, "/workspace/a"))).toBe("kept");
    }),
  );
});
