import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { inserted } from "@loft/database/statements";
import { fileId, parseFileId } from "@loft/domain/FilePlace";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Craft } from "../Craft.ts";
import { CraftStore, Page } from "./CraftStore.ts";

const Row = Schema.Struct({ ...Craft.fields, file: Schema.String });
const asCrafts = rows(Schema.Struct({ title: Schema.String, file: Schema.String }));
const asPages = rows(Page);
const asNumbers = rows(Schema.Struct({ number: Schema.Int }));
const asIds = rows(Schema.Struct({ id: Schema.String }));

export const makeCraftStore = Effect.fn("makeCraftStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting)("plugin_crafts.crafts", Row);

  return CraftStore.of({
    of: (id) =>
      sql`
        SELECT c.id::text, c.file, c.title, ${millisOf(sql, "c.shown_at")} AS "shownAt", (
          SELECT json_agg(json_build_object('number', v.number, 'shownAt', ${millisOf(sql, "v.shown_at")})
            ORDER BY v.number)
          FROM plugin_crafts.versions v WHERE v.craft_id = c.id
        ) AS versions
        FROM plugin_crafts.crafts c WHERE c.project_id = ${uuid(id)} ORDER BY c.shown_at DESC
      `.pipe(
        fitting,
        Effect.map((all) =>
          all.flatMap(({ id: craftId, file: written, title, shownAt, versions }) => {
            const file = parseFileId(written);
            return file === undefined
              ? []
              : [{ id: craftId, title, shownAt, versions, file: { place: file.place, path: file.path } }];
          }),
        ),
      ),
    get: (id) =>
      sql`SELECT title, file FROM plugin_crafts.crafts WHERE id = ${uuid(id)}`.pipe(
        asCrafts,
        Effect.map(([found]) => {
          const of = found === undefined ? undefined : parseFileId(found.file);
          return (
            found && of && { projectId: of.projectId, title: found.title, file: { place: of.place, path: of.path } }
          );
        }),
      ),
    keep: ({ projectId, file, title, page }) =>
      sql.withTransaction(
        Effect.gen(function* () {
          const time = yield* now;
          // It holds the row until the end, so two at the same moment come one after the other.
          const { id } = yield* sql`
            INSERT INTO plugin_crafts.crafts (project_id, file, title, shown_at)
            VALUES (${uuid(projectId)}, ${fileId(projectId, file)}, ${title}, ${time})
            ON CONFLICT (file) DO UPDATE SET title = EXCLUDED.title, shown_at = EXCLUDED.shown_at
            RETURNING id::text
          `.pipe(asIds, inserted);
          const [last] = yield* sql`
            SELECT number, page FROM plugin_crafts.versions WHERE craft_id = ${id} ORDER BY number DESC LIMIT 1
          `.pipe(asPages);
          if (last?.page === page) {
            return last.number;
          }
          const number = (last?.number ?? 0) + 1;
          yield* sql`
            INSERT INTO plugin_crafts.versions (craft_id, number, page, shown_at)
            VALUES (${id}, ${number}, ${page}, ${time})
          `;
          return number;
        }),
      ),
    copyAll: Effect.fn("CraftStore.copyAll")(function* (from, to) {
      const all = yield* sql`SELECT title, file FROM plugin_crafts.crafts WHERE project_id = ${uuid(from)}`.pipe(
        asCrafts,
      );
      for (const { file } of all) {
        const of = parseFileId(file);
        if (of !== undefined) {
          yield* sql`
            WITH copy AS (
              INSERT INTO plugin_crafts.crafts (project_id, file, title, shown_at)
              SELECT ${to}::uuid, ${fileId(to, of)}, title, shown_at FROM plugin_crafts.crafts WHERE file = ${file}
              RETURNING id
            )
            INSERT INTO plugin_crafts.versions (craft_id, number, page, shown_at)
            SELECT copy.id, v.number, v.page, v.shown_at
            FROM copy, plugin_crafts.versions v JOIN plugin_crafts.crafts c ON c.id = v.craft_id WHERE c.file = ${file}
          `;
        }
      }
    }),
    page: (id, file, number) =>
      sql`
        SELECT v.number, v.page FROM plugin_crafts.versions v JOIN plugin_crafts.crafts c ON c.id = v.craft_id
        WHERE c.file = ${fileId(id, file)} AND ${number === undefined ? sql`true` : sql`v.number = ${number}`}
        ORDER BY v.number DESC LIMIT 1
      `.pipe(
        asPages,
        Effect.map(([found]) => found),
      ),
    last: (id, file) =>
      sql`
        SELECT v.number FROM plugin_crafts.versions v JOIN plugin_crafts.crafts c ON c.id = v.craft_id
        WHERE c.file = ${fileId(id, file)} ORDER BY v.number DESC LIMIT 1
      `.pipe(
        asNumbers,
        Effect.map(([found]) => found?.number),
      ),
  });
});

export const CraftStoreLive = Layer.effect(CraftStore, makeCraftStore());
