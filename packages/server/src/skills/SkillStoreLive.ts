import { setZones, zonesOf } from "@loft/database/zones";
import { ProjectId } from "@loft/domain/ProjectId";
import { ALL_ZONES, NO_ZONE, Zones } from "@loft/domain/Zones";
import { makeFitting, millisOf, orNotFound, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { versionJson } from "./versionJson.ts";
import * as Skill from "@loft/domain/Skill";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { CredentialUser } from "../catalog/CredentialUser.ts";
import { SkillStore, StoredFile } from "./SkillStore.ts";
import type { WholeVersion } from "./SkillStore.ts";

const ZONED = { table: "skills", id: "name", named: "skill_zones", whose: "skill" };
const SkillRow = Schema.Struct({ ...Skill.Skill.fields, zones: Zones, projectId: Schema.NullOr(ProjectId) });
const skillOf = ({ projectId, zones, ...skill }: typeof SkillRow.Type): Skill.Skill =>
  projectId === null ? { ...skill, zones } : { ...skill, projectId };
const asSkills = rows(SkillRow);
const asFiles = rows(StoredFile);
const asContents = rows(Schema.Struct({ path: Schema.String, isExecutable: Schema.Boolean, bytes: Schema.Uint8Array }));
const asCredentialUsers = rows(Schema.Struct({ name: CredentialUser.fields.name, ref: CredentialUser.fields.ref }));
const encodeSource = Schema.encodeEffect(Schema.fromJsonString(Skill.SkillSource));
const sourceJson = (source: Skill.SkillSource) => Effect.orDie(encodeSource(source));

export const makeSkillStore = Effect.fn("makeSkillStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fitting = (yield* makeFitting())("skills", SkillRow, "name");

  const statement = (condition: Statement.Fragment) => sql`
      SELECT name, source, current, newer, problem, project_id::text AS "projectId", ${zonesOf(sql, ZONED, "skills")} AS zones,
        ${millisOf(sql, "updated_at")} AS "updatedAt",
        ${millisOf(sql, "checked_at")} AS "checkedAt"
      FROM skills WHERE ${condition}
    `;
  const skills = (condition: Statement.Fragment) =>
    Effect.map(asSkills(statement(condition)), (all) => all.map(skillOf));
  const files = (condition: Statement.Fragment) =>
    sql`
      SELECT skill, is_newer AS "isNewer", path, size, executable AS "isExecutable", digest
      FROM skill_files WHERE ${condition} ORDER BY path COLLATE "C"
    `.pipe(asFiles);
  const contents = (condition: Statement.Fragment) =>
    sql`
      SELECT path, executable AS "isExecutable", content AS bytes FROM skill_files WHERE ${condition}
    `.pipe(asContents);
  const list = statement(sql`true ORDER BY name`);

  const putFiles = Effect.fnUntraced(function* (skill: Skill.SkillName, isNewer: boolean, all: WholeVersion["files"]) {
    yield* sql`DELETE FROM skill_files WHERE skill = ${skill} AND is_newer = ${isNewer}`;
    for (const { path, isExecutable, size, digest, bytes } of all) {
      yield* sql`
        INSERT INTO skill_files (skill, is_newer, path, executable, size, digest, content)
        VALUES (${skill}, ${isNewer}, ${path}, ${isExecutable}, ${size}, ${digest}, ${bytes})
      `;
    }
  });

  const allInStore = Effect.all({ skills: skills(sql`true ORDER BY name`), files: files(sql`true`) });
  const listInStore = Effect.map(fitting(list), (all) => all.map(skillOf));

  const credentialUsers = sql`
    SELECT name, source->>'credential' AS ref FROM skills WHERE source->>'credential' IS NOT NULL ORDER BY name
  `.pipe(asCredentialUsers);

  const get: SkillStore["Service"]["get"] = Effect.fn("SkillStore.get")((name) =>
    Effect.map(skills(sql`name = ${name}`), ([skill]) => skill),
  );

  const locked: SkillStore["Service"]["locked"] = Effect.fn("SkillStore.locked")((name) =>
    Effect.map(skills(sql`name = ${name} FOR UPDATE`), ([skill]) => skill),
  );

  const filesInStore: SkillStore["Service"]["files"] = Effect.fn("SkillStore.files")((names) =>
    files(sql`skill = ANY(${names})`),
  );

  const content = Effect.fn("SkillStore.content")((digest: string) =>
    Effect.map(contents(sql`digest = ${digest} LIMIT 1`), ([file]) => file?.bytes),
  );

  const contentsInStore: SkillStore["Service"]["contents"] = Effect.fn("SkillStore.contents")((name) =>
    contents(sql`skill = ${name} AND NOT is_newer`),
  );

  const setScope: SkillStore["Service"]["setScope"] = Effect.fn("SkillStore.setScope")(function* (
    name,
    { projectId, zones },
  ) {
    if (projectId !== undefined) {
      yield* sql`SELECT 1 FROM projects WHERE id = ${uuid(projectId)} FOR KEY SHARE`.pipe(
        orNotFound("Project", projectId),
      );
    }
    yield* sql`UPDATE skills SET project_id = ${projectId ?? null} WHERE name = ${name} RETURNING name`.pipe(
      orNotFound("Skill", name),
    );
    // A project that is purged must leave the skill in no zone, including for built-ins brought back at startup.
    yield* Effect.provideService(
      setZones(ZONED, name, projectId === undefined ? (zones ?? ALL_ZONES) : NO_ZONE),
      SqlClient.SqlClient,
      sql,
    );
  }, sql.withTransaction);

  const add: SkillStore["Service"]["add"] = Effect.fn("SkillStore.add")(function* (name, source, version, newId) {
    const time = yield* now;
    yield* sql`
      INSERT INTO skills (name, source, current, checked_at, made_as, updated_at) VALUES (
        ${name}, ${yield* sourceJson(source)}::text::jsonb, ${yield* versionJson(version)}::text::jsonb,
        CASE WHEN ${Skill.placeOf(source) !== undefined}::boolean THEN ${time} END,
        ${newId ?? null}::uuid, ${time}
      )
    `;
    yield* putFiles(name, false, version.files);
  }, sql.withTransaction);

  const hasMadeAs = Effect.fn("SkillStore.hasMadeAs")((newId: string) =>
    Effect.map(sql`SELECT 1 FROM skills WHERE made_as = ${uuid(newId)} LIMIT 1`, (found) => found.length > 0),
  );

  const bring: SkillStore["Service"]["bring"] = Effect.fn("SkillStore.bring")(function* (name, version, plugin) {
    const source = yield* sourceJson({ _tag: "BuiltIn", ...(plugin === undefined ? {} : { plugin }) });
    const changed = yield* sql`
      INSERT INTO skills (name, source, current, updated_at)
      VALUES (${name}, ${source}::text::jsonb, ${yield* versionJson(version)}::text::jsonb, ${yield* now})
      ON CONFLICT (name) DO UPDATE SET source = excluded.source, current = excluded.current, updated_at = excluded.updated_at
      WHERE skills.source->>'_tag' = 'BuiltIn'
        AND (skills.source <> excluded.source OR skills.current->>'digest' <> excluded.current->>'digest')
      RETURNING name
    `;
    if (changed.length > 0) {
      yield* putFiles(name, false, version.files);
    }
  }, sql.withTransaction);

  const change: SkillStore["Service"]["change"] = Effect.fn("SkillStore.change")(function* (name, version) {
    yield* putFiles(name, false, version.files);
    yield* sql`
      UPDATE skills SET current = ${yield* versionJson(version)}::text::jsonb, updated_at = ${yield* now} WHERE name = ${name}
    `;
  }, sql.withTransaction);

  const confirm: SkillStore["Service"]["confirm"] = Effect.fn("SkillStore.confirm")(function* (name, version) {
    yield* putFiles(name, true, []);
    yield* sql`
      UPDATE skills SET newer = NULL, current = ${yield* versionJson(version)}::text::jsonb WHERE name = ${name}
    `;
  }, sql.withTransaction);

  const setNewer: SkillStore["Service"]["setNewer"] = Effect.fn("SkillStore.setNewer")(function* (name, version) {
    const newer = version === undefined ? null : yield* versionJson(version);
    yield* putFiles(name, true, version?.files ?? []);
    yield* sql`UPDATE skills SET newer = ${newer}::text::jsonb WHERE name = ${name}`;
  }, sql.withTransaction);

  const take: SkillStore["Service"]["take"] = Effect.fn("SkillStore.take")(function* (name) {
    yield* sql`DELETE FROM skill_files WHERE skill = ${name} AND NOT is_newer`;
    yield* sql`UPDATE skill_files SET is_newer = false WHERE skill = ${name}`;
    yield* sql`UPDATE skills SET current = newer, newer = NULL, updated_at = ${yield* now} WHERE name = ${name}`;
  }, sql.withTransaction);

  const noteChecked: SkillStore["Service"]["noteChecked"] = Effect.fn("SkillStore.noteChecked")(
    function* (names, problem) {
      yield* sql`UPDATE skills SET checked_at = ${yield* now}, problem = ${problem} WHERE name = ANY(${names})`;
    },
  );

  const remove: SkillStore["Service"]["remove"] = Effect.fn("SkillStore.remove")(function* (name) {
    yield* sql`DELETE FROM skills WHERE name = ${name}`;
  });

  return SkillStore.of({
    all: allInStore,
    list: listInStore,
    credentialUsers,
    get,
    locked,
    files: filesInStore,
    content,
    contents: contentsInStore,
    setScope,
    add,
    hasMadeAs,
    bring,
    change,
    confirm,
    setNewer,
    take,
    noteChecked,
    remove,
  });
});

export const SkillStoreLive = Layer.effect(SkillStore, makeSkillStore());
