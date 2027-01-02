import { makeFitting, millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { versionJson } from "./versionJson.ts";
import { CalledSkillStore, StoredCalledFile, StoredCalledSkill } from "./CalledSkillStore.ts";
import type { ReadSkill } from "./CalledSkillStore.ts";

const asSkills = rows(StoredCalledSkill);
const asFiles = rows(StoredCalledFile);
const asContents = rows(Schema.Struct({ bytes: Schema.Uint8Array }));

export const makeCalledSkillStore = Effect.fn("makeCalledSkillStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("called_skills", StoredCalledSkill, "name");

  const skills = (condition: Statement.Fragment) => sql`
    SELECT project_id::text AS "projectId", server, name, version, ${millisOf(sql, "called_at")} AS "calledAt"
    FROM called_skills WHERE ${condition} ORDER BY server, name
  `;
  const files = (condition: Statement.Fragment) =>
    sql`
      SELECT project_id::text AS "projectId", server, name, path, size, executable AS "isExecutable", digest
      FROM called_skill_files WHERE ${condition} ORDER BY server, name, path COLLATE "C"
    `.pipe(asFiles);

  const all = Effect.all({ skills: asSkills(skills(sql`true`)), files: files(sql`true`) });
  const ofProject = Effect.fn("CalledSkillStore.ofProject")((id: ProjectId) =>
    fitting(skills(sql`project_id = ${uuid(id)}`)),
  );
  const filesInStore = Effect.fn("CalledSkillStore.files")((id: ProjectId) => files(sql`project_id = ${uuid(id)}`));

  const content: CalledSkillStore["Service"]["content"] = Effect.fn("CalledSkillStore.content")(
    ({ projectId, server, name, path }) =>
      sql`
      SELECT content AS bytes FROM called_skill_files
      WHERE project_id = ${uuid(projectId)} AND server = ${server} AND name = ${name} AND path = ${path}
    `.pipe(
        asContents,
        Effect.map(([file]) => file?.bytes),
      ),
  );

  const put = Effect.fn("CalledSkillStore.put")(function* (id: ProjectId, { server, name, version }: ReadSkill) {
    const json = yield* versionJson(version);
    // Its files are written anew behind this row, so that two who call it at once come one after another.
    yield* sql`
      INSERT INTO called_skills (project_id, server, name, version, called_at)
      VALUES (${id}, ${server}, ${name}, ${json}::text::jsonb, ${yield* now})
      ON CONFLICT (project_id, server, name) DO UPDATE SET version = excluded.version, called_at = excluded.called_at
    `;
    yield* sql`DELETE FROM called_skill_files WHERE project_id = ${id} AND server = ${server} AND name = ${name}`;
    for (const { path, isExecutable, size, digest: ofFile, bytes } of version.files) {
      yield* sql`
        INSERT INTO called_skill_files (project_id, server, name, path, executable, size, digest, content)
        VALUES (${id}, ${server}, ${name}, ${path}, ${isExecutable}, ${size}, ${ofFile}, ${bytes})
      `;
    }
  }, sql.withTransaction);

  return CalledSkillStore.of({ all, ofProject, files: filesInStore, content, put });
});

export const CalledSkillStoreLive = Layer.effect(CalledSkillStore, makeCalledSkillStore());
