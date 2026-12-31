import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { atomically, query } from "@loft/database/statements";
import { Appearance, BuiltInId, Look, USUAL } from "@loft/domain/Theme";
import type { Chosen, OwnThemeId, Theme, ThemeId } from "@loft/domain/Theme";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Themes } from "./Themes.ts";

const asAppearances = rows(Appearance);
const encodeLook = Schema.encodeEffect(Schema.fromJsonString(Look));
const isBuiltIn = Schema.is(BuiltInId);

export const makeThemes = Effect.fn("makeThemes")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const provideSql = Effect.provideService(SqlClient.SqlClient, sql);

  /** In one statement, so that what it says belongs together. */
  const appearance = sql`
    SELECT revision, json_build_object('mode', mode, 'light', light, 'dark', dark, 'motion', motion,
        'closeButtons', close_buttons, 'closeOnIcon', close_on_icon, 'toolCalls', tool_calls, 'thinking', thinking,
        'answers', answers, 'workLine', work_line, 'questions', questions,
        'answeredQuestions', answered_questions) AS chosen,
      (
        SELECT coalesce(json_agg(json_build_object('id', id, 'name', name, 'base', base, 'look', look)
          ORDER BY created_at, id), '[]') FROM themes
      ) AS themes
    FROM appearance
  `.pipe(
    asAppearances,
    query,
    Effect.flatMap(([only]) => (only === undefined ? Effect.die("The appearance has no row") : Effect.succeed(only))),
  );
  const save = Effect.fnUntraced(function* ({ id, name, base, look }: Theme) {
    const json = yield* Effect.orDie(encodeLook(look));
    yield* query(sql`
      INSERT INTO themes (id, name, base, look, created_at)
      VALUES (${id}::text::uuid, ${name}, ${base}, ${json}::text::jsonb, ${yield* now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, base = excluded.base, look = excluded.look
    `);
  });
  const choose = Effect.fnUntraced(function* (wanted: Chosen) {
    const { mode, light, dark, motion, closeButtons, closeOnIcon, toolCalls, thinking, answers, workLine } = wanted;
    const { questions, answeredQuestions } = wanted;
    const { themes, chosen } = yield* appearance;
    const ifThere = (id: ThemeId, otherwise: ThemeId) =>
      isBuiltIn(id) || themes.some((theme) => theme.id === id) ? id : otherwise;
    yield* query(sql`
      UPDATE appearance SET mode = ${mode}, light = ${ifThere(light, chosen.light)},
        dark = ${ifThere(dark, chosen.dark)}, motion = ${motion}, close_buttons = ${closeButtons},
        close_on_icon = ${closeOnIcon}, tool_calls = ${toolCalls}, thinking = ${thinking}, answers = ${answers},
        work_line = ${workLine}, questions = ${questions}, answered_questions = ${answeredQuestions}
    `);
  });
  const remove = Effect.fnUntraced(function* (id: OwnThemeId) {
    yield* query(sql`DELETE FROM themes WHERE id = ${uuid(id)}`);
    yield* query(sql`
      UPDATE appearance SET light = CASE light WHEN ${id} THEN ${USUAL.light} ELSE light END,
        dark = CASE dark WHEN ${id} THEN ${USUAL.dark} ELSE dark END
    `);
  });

  return Themes.of({
    appearance,
    change: Effect.fn("Themes.change")(
      function* (change) {
        // Counted first: another change waits for this one, and its answer has both.
        yield* query(sql`UPDATE appearance SET revision = revision + 1`);
        yield* Effect.forEach(change.save, save, { discard: true });
        if (change.chosen !== undefined) {
          yield* choose(change.chosen);
        }
        yield* Effect.forEach(change.remove, remove, { discard: true });
        return yield* appearance;
      },
      atomically,
      provideSql,
    ),
  });
});

export const ThemesLive = Layer.effect(Themes, makeThemes());
