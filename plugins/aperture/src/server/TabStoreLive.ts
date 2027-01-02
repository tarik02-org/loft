import { rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import type { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { BrowserTab } from "../Browser.ts";
import type { BrowserId, TabIcon, TabRef } from "../Browser.ts";
import { KnownTab, REMEMBERED, TabStore } from "./TabStore.ts";

const asTabs = rows(BrowserTab);
const asKnown = rows(KnownTab);
const asIcons = rows(Schema.Struct({ type: Schema.String, bytes: Schema.Uint8Array }));

export const makeTabStore = Effect.fn("makeTabStore")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const columns = sql`browser_id::text AS id, tab, title, url, is_open AS "isOpen"`;
  const order = sql`ORDER BY is_open DESC, closed_at DESC, tab`;
  const known = (condition: Statement.Fragment) =>
    asKnown(sql`
      SELECT ${columns}, is_unwanted AS "isUnwanted" FROM plugin_aperture.tabs WHERE ${condition} ${order}
    `);

  const all = asTabs(sql`SELECT ${columns} FROM plugin_aperture.tabs ${order}`);

  const ofProject = Effect.fn("TabStore.ofProject")((id: ProjectId) =>
    asTabs(sql`
      SELECT ${columns} FROM plugin_aperture.tabs
      WHERE browser_id IN (SELECT id FROM plugin_aperture.browsers WHERE project_id = ${uuid(id)}) ${order}
    `),
  );

  const ofBrowser = Effect.fn("TabStore.ofBrowser")((id: BrowserId) => known(sql`browser_id = ${uuid(id)}`));

  const get = Effect.fn("TabStore.get")(({ id, tab }: TabRef) =>
    Effect.map(known(sql`browser_id = ${uuid(id)} AND tab = ${tab}`), ([found]) => found),
  );

  const seen = Effect.fn("TabStore.seen")(function* (
    id: BrowserId,
    there: ReadonlyArray<Pick<BrowserTab, "tab" | "title" | "url">>,
    gone: ReadonlyArray<number>,
  ) {
    yield* Effect.forEach(
      there,
      ({ tab, title, url }) => sql`
        INSERT INTO plugin_aperture.tabs (browser_id, tab, title, url, is_open)
        VALUES (${id}, ${tab}, ${title}, ${url}, true)
        ON CONFLICT (browser_id, tab) DO UPDATE SET title = excluded.title, url = excluded.url,
          is_open = NOT tabs.is_unwanted, closed_at = CASE WHEN tabs.is_unwanted THEN tabs.closed_at END
      `,
      { discard: true },
    );
    yield* Effect.forEach(
      gone,
      (tab) =>
        Effect.flatMap(
          now,
          (time) => sql`
          UPDATE plugin_aperture.tabs
          SET is_open = false, is_unwanted = false, closed_at = coalesce(closed_at, ${time})
          WHERE browser_id = ${uuid(id)} AND tab = ${tab}
        `,
        ),
      { discard: true },
    );
    yield* sql`
      DELETE FROM plugin_aperture.tabs
      WHERE browser_id = ${uuid(id)} AND NOT is_open AND NOT is_unwanted AND tab NOT IN (
        SELECT tab FROM plugin_aperture.tabs
        WHERE browser_id = ${uuid(id)} AND NOT is_open ORDER BY closed_at DESC, tab DESC LIMIT ${REMEMBERED}
      )
    `;
  }, sql.withTransaction);

  const close = Effect.fn("TabStore.close")(function* ({ id, tab }: TabRef) {
    const time = yield* now;
    yield* sql`
      INSERT INTO plugin_aperture.tabs (browser_id, tab, title, url, is_open, is_unwanted, closed_at)
      VALUES (${id}, ${tab}, '', '', false, true, ${time})
      ON CONFLICT (browser_id, tab) DO UPDATE SET is_open = false, is_unwanted = true, closed_at = ${time}
    `;
  });

  const icon = Effect.fn("TabStore.icon")((id: BrowserId, site: string) =>
    Effect.map(
      asIcons(sql`SELECT type, bytes FROM plugin_aperture.icons WHERE browser_id = ${uuid(id)} AND site = ${site}`),
      ([kept]) => (kept === undefined ? undefined : { type: kept.type, bytes: Uint8Array.from(kept.bytes) }),
    ),
  );

  const keepIcon = Effect.fn("TabStore.keepIcon")(function* (id: BrowserId, site: string, { type, bytes }: TabIcon) {
    yield* sql`
      INSERT INTO plugin_aperture.icons (browser_id, site, type, bytes) VALUES (${id}, ${site}, ${type}, ${bytes})
      ON CONFLICT (browser_id, site) DO UPDATE SET type = excluded.type, bytes = excluded.bytes
    `;
  });

  return TabStore.of({ all, ofProject, ofBrowser, get, seen, close, icon, keepIcon });
});

export const TabStoreLive = Layer.effect(TabStore, makeTabStore());
