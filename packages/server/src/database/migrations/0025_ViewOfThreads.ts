import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What a person chose of tool calls, thoughts and the line of a turn is the view of threads now, in the settings.
 * That the line is above says nothing of what they want, as it was so for who never chose. `appearance.tool_calls`,
 * `thinking` and `work_line` stay as they are, for a version from before.
 */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE global_settings SET settings = settings || jsonb_build_object('view', chosen.view)
    FROM (
      SELECT jsonb_strip_nulls(jsonb_build_object(
        'isTogether', CASE WHEN tool_calls = 'each' THEN false END,
        'folds', CASE WHEN tool_calls = 'each' THEN false END,
        'shows.thinking', CASE WHEN thinking = 'hidden' THEN false END,
        'line', NULLIF(NULLIF(work_line, 'above'), 'hidden')
      )) AS view
      FROM appearance
    ) AS chosen
    WHERE chosen.view <> '{}'::jsonb
  `;
});
