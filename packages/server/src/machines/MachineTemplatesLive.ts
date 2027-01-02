import { NotFound } from "@loft/domain/error";
import { repositoryOf } from "@loft/domain/Image";
import { MachineSpec, Template } from "@loft/domain/Template";
import type { NewTemplate, TemplateId } from "@loft/domain/Template";
import { setZones, zonesOf } from "@loft/database/zones";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { rows, uuid } from "@loft/database/Store";
import { mustBeThere, query, rejectable } from "@loft/database/statements";
import { PLACES } from "../catalog/InstanceNamesLive.ts";
import { MachineTemplates } from "./MachineTemplates.ts";

const ZONED = { table: "machine_templates", id: "id", named: "machine_template_zones", whose: "template_id" };
const { id: templateId, name, zones, growsTo, follows } = Template.fields;
/** An older version of Loft writes no `follows`, and so a template that it changes does not follow any more. */
const Kept = Schema.Struct({ ...MachineSpec.fields, growsTo, follows });
const asTemplates = rows(Schema.Struct({ id: templateId, name, zones, spec: Kept }));
const asIds = rows(Schema.Struct({ id: templateId }));
const encodeSpec = Schema.encodeEffect(Schema.fromJsonString(Kept));

export const makeMachineTemplates = Effect.fn("makeMachineTemplates")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const templatesOf = (condition: Statement.Fragment) =>
    sql`
      SELECT t.id::text, t.name, t.spec, ${zonesOf(sql, ZONED, "t")} AS zones
      FROM machine_templates t WHERE ${condition} ORDER BY t.name
    `.pipe(
      asTemplates,
      query,
      Effect.map((all) => all.map(({ spec, ...template }): Template => ({ ...template, ...spec }))),
    );

  const get = Effect.fn("MachineTemplates.get")(function* (id: TemplateId) {
    const [template] = yield* templatesOf(sql`t.id = ${uuid(id)}`);
    return template ?? (yield* new NotFound({ entity: "Template", id }));
  });

  /** Writes the row that `write` is, and the zones that belong to it. */
  const save = Effect.fnUntraced(function* (
    { name: _name, zones: into, ...spec }: NewTemplate,
    write: (spec: string) => Statement.Statement<object>,
  ) {
    const json = yield* Effect.orDie(encodeSpec(spec));
    return yield* Effect.gen(function* () {
      const [written] = yield* write(json).pipe(asIds);
      if (written !== undefined) {
        yield* setZones(ZONED, written.id, into).pipe(Effect.provideService(SqlClient.SqlClient, sql));
      }
      return written?.id;
    }).pipe(sql.withTransaction, rejectable);
  });

  const list = templatesOf(sql`true`);

  const create = Effect.fn("MachineTemplates.create")(function* (input: NewTemplate, newId?: string) {
    const id = yield* save(
      input,
      (spec) =>
        sql`
          INSERT INTO machine_templates (id, name, spec)
          VALUES (${newId ?? sql`DEFAULT`}, ${input.name}, ${spec}::text::jsonb) RETURNING id::text
        `,
    );
    return yield* Effect.orDie(Effect.flatMap(mustBeThere("template")(id), get));
  });

  const update = Effect.fn("MachineTemplates.update")(function* (id: TemplateId, input: NewTemplate) {
    yield* Effect.gen(function* () {
      yield* sql`SELECT FROM machine_templates WHERE id = ${uuid(id)} FOR UPDATE`;
      const [now] = yield* templatesOf(sql`t.id = ${uuid(id)}`);
      const isKept =
        input.follows !== undefined &&
        now?.follows === input.follows &&
        repositoryOf(now.image) === repositoryOf(input.image);
      yield* save(
        isKept ? { ...input, image: now.image } : input,
        (spec) => sql`
        UPDATE machine_templates SET name = ${input.name}, spec = ${spec}::text::jsonb
        WHERE id = ${uuid(id)} RETURNING id::text
      `,
      );
    }).pipe(sql.withTransaction, rejectable);
    return yield* get(id);
  });

  const changeImage: MachineTemplates["Service"]["changeImage"] = Effect.fn("MachineTemplates.changeImage")(function* (
    { id, image, follows: tag = null },
    to,
  ) {
    const changed = yield* sql`
      UPDATE machine_templates SET spec = spec || jsonb_build_object('image', ${to}::text)
      WHERE id = ${uuid(id)} AND spec->>'image' = ${image} AND spec->>'follows' IS NOT DISTINCT FROM ${tag}
      RETURNING id::text
    `.pipe(asIds, query);
    return changed.length > 0;
  });

  const remove = Effect.fn("MachineTemplates.remove")(function* (id: TemplateId) {
    yield* Effect.gen(function* () {
      yield* sql`DELETE FROM machine_templates WHERE id = ${uuid(id)}`;
      // Or it would hide what a wider place says.
      for (const place of PLACES) {
        yield* sql`UPDATE ${sql(place)} SET settings = settings - 'template' WHERE settings->>'template' = ${id}`;
      }
    }).pipe(sql.withTransaction, query);
  });

  return MachineTemplates.of({ list, get, create, update, changeImage, remove });
});

export const MachineTemplatesLive = Layer.effect(MachineTemplates, makeMachineTemplates());
