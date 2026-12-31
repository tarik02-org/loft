import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** `provider_models.own`: whether a model sees images is one of the things that it takes. */
export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    UPDATE provider_models
    SET own = own - 'images' || jsonb_build_object(
      'takes', CASE own->'images' WHEN 'true' THEN '["text", "image"]'::jsonb ELSE '["text"]'::jsonb END
    )
    WHERE own ? 'images'
  `;
});
