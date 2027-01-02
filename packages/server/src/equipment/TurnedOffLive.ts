import { oncePerMoment } from "@loft/database/Moment";
import { query } from "@loft/database/statements";
import { makeFitting } from "@loft/database/Store";
import { TurnedOff as Row } from "@loft/domain/TurnedOff";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import { together } from "@loft/database/together";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SqlClient from "effect/sql/SqlClient";

import { Changes } from "../changes/Changes.ts";
import { TurnedOff } from "./TurnedOff.ts";

export const makeTurnedOff = Effect.fn("makeTurnedOff")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const { topics } = yield* Changes;
  const fitting = (yield* makeFitting())("turned_off", Row, "row");
  const list = oncePerMoment(() =>
    query(fitting(together(sql, sql`SELECT page, row FROM turned_off ORDER BY page, row`))),
  )(undefined);

  const has = Effect.fn("TurnedOff.has")(({ page, row }: SettingsPlace) =>
    Effect.map(list, (all) => all.some((one) => one.page === page && one.row === row)),
  );

  const changes = topics.pipe(
    Stream.filter((news) => news.includes("turnedOff")),
    Stream.map(() => {}),
  );

  const set: TurnedOff["Service"]["set"] = Effect.fn("TurnedOff.set")(function* ({ page, row }, isOff) {
    yield* isOff
      ? sql`INSERT INTO turned_off (page, row) VALUES (${page}, ${row}) ON CONFLICT DO NOTHING`
      : sql`DELETE FROM turned_off WHERE page = ${page} AND row = ${row}`;
  }, query);

  return TurnedOff.of({ list, has, changes, set });
});

export const TurnedOffLive = Layer.effect(TurnedOff, makeTurnedOff());
