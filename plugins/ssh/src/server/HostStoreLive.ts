import { rows, uuid } from "@loft/database/Store";
import { now, timeOf } from "@loft/database/time";
import { together } from "@loft/database/together";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { Shell } from "../Host.ts";
import type { HostId } from "../Host.ts";
import { HostStore, HostUpload, StoredHost } from "./HostStore.ts";
import { setZones, zonesOf } from "@loft/database/zones";
import type { TerminalId } from "@loft/domain/Terminal";

const asHosts = rows(StoredHost);
const asShells = rows(Shell);
const asUploads = rows(HostUpload);

const ZONED = { table: "plugin_ssh.hosts", id: "id", named: "plugin_ssh.host_zones", whose: "host_id" };

export const makeHostStore = Effect.fn("makeHostStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const shells = (condition: Statement.Fragment) =>
    asShells(sql`
      SELECT id::text, host_id::text AS "hostId", terminal_id::text AS "terminalId", is_page AS "isPage"
      FROM plugin_ssh.shells WHERE ${condition}
    `);
  const uploads = (condition: Statement.Fragment) =>
    asUploads(sql`
      SELECT id::text, host_id::text AS "hostId", path, part, size::float8 AS size, written::float8 AS written
      FROM plugin_ssh.uploads WHERE ${condition}
    `);
  const one = (condition: Statement.Fragment) => Effect.map(shells(condition), ([shell]) => shell);

  // Asked for each message, with what other plugins have.
  const all = asHosts(
    together(
      sql,
      sql`
    SELECT id::text, name, address, port, user_name AS "user", credential,
      array(SELECT jump_id::text FROM plugin_ssh.jumps WHERE host_id = h.id ORDER BY place) AS "jumpIds",
      group_name AS "group", about, key,
      ${zonesOf(sql, ZONED, "h")} AS zones
    FROM plugin_ssh.hosts h ORDER BY lower(name)
  `,
    ),
  );

  const put = Effect.fn("HostStore.put")(function* (host: Omit<StoredHost, "key">) {
    const { id, name, address, port, user, credential, jumpIds, group, about, zones } = host;
    yield* sql`
      INSERT INTO plugin_ssh.hosts (id, name, address, port, user_name, credential, group_name, about, created_at)
      VALUES (${id}, ${name}, ${address}, ${port}, ${user}, ${credential}, ${group}, ${about},
        ${yield* now})
      ON CONFLICT (id) DO UPDATE SET name = excluded.name, address = excluded.address, port = excluded.port,
        user_name = excluded.user_name, credential = excluded.credential,
        group_name = excluded.group_name, about = excluded.about
    `;
    yield* sql`DELETE FROM plugin_ssh.jumps WHERE host_id = ${id}`;
    yield* sql`
      INSERT INTO plugin_ssh.jumps (host_id, place, jump_id)
      SELECT ${id}::uuid, place - 1, jump_id FROM unnest(${jumpIds}::uuid[]) WITH ORDINALITY AS way (jump_id, place)
    `;
    yield* Effect.provideService(Effect.orDie(setZones(ZONED, id, zones)), SqlClient.SqlClient, sql);
  }, sql.withTransaction);

  const rename = Effect.fn("HostStore.rename")(function* (id: HostId, name: string) {
    yield* sql`UPDATE plugin_ssh.hosts SET name = ${name} WHERE id = ${uuid(id)}`;
  });

  const trust = Effect.fn("HostStore.trust")(function* (id: HostId, key: string) {
    yield* sql`UPDATE plugin_ssh.hosts SET key = ${key} WHERE id = ${uuid(id)}`;
  });

  const remove = Effect.fn("HostStore.remove")(function* (id: HostId) {
    yield* sql`DELETE FROM plugin_ssh.hosts WHERE id = ${uuid(id)}`;
  });

  const shellsInStore = shells(sql`true`);

  const shell = Effect.fn("HostStore.shell")((id: string) => one(sql`id = ${uuid(id)}`));

  const pageOf = Effect.fn("HostStore.pageOf")((id: HostId) => one(sql`host_id = ${uuid(id)} AND is_page`));

  const shellsOf = Effect.fn("HostStore.shellsOf")((id: HostId) => shells(sql`host_id = ${uuid(id)}`));

  const open = Effect.fn("HostStore.open")(function* (
    { id, hostId, terminalId, isPage }: Shell,
    instead: TerminalId | null,
  ) {
    const written =
      instead === null
        ? yield* sql`
            INSERT INTO plugin_ssh.shells (id, host_id, terminal_id, is_page)
            VALUES (${id}, ${hostId}, ${terminalId}, ${isPage}) ON CONFLICT DO NOTHING RETURNING id
          `
        : yield* sql`
            UPDATE plugin_ssh.shells SET terminal_id = ${terminalId}
            WHERE id = ${id} AND terminal_id = ${instead} RETURNING id
          `;
    return written.length > 0;
  });

  const beginUpload = Effect.fn("HostStore.beginUpload")(function* ({
    id,
    hostId,
    path,
    part,
    size,
  }: Omit<HostUpload, "written">) {
    yield* sql`
      INSERT INTO plugin_ssh.uploads (id, host_id, path, part, size, touched_at)
      VALUES (${id}, ${hostId}, ${path}, ${part}, ${size}, ${yield* now})
    `;
  });

  const uploadInStore = Effect.fn("HostStore.upload")((id: string) =>
    Effect.map(uploads(sql`id = ${uuid(id)}`), ([upload]) => upload),
  );

  const written = Effect.fn("HostStore.written")(function* (id: string, to: number) {
    yield* sql`UPDATE plugin_ssh.uploads SET written = ${to}, touched_at = ${yield* now} WHERE id = ${uuid(id)}`;
  });

  const endUpload = Effect.fn("HostStore.endUpload")(function* (id: string) {
    yield* sql`DELETE FROM plugin_ssh.uploads WHERE id = ${uuid(id)}`;
  });

  const abandoned = Effect.fn("HostStore.abandoned")((before: number) => uploads(sql`touched_at < ${timeOf(before)}`));

  const close = Effect.fn("HostStore.close")(function* (id: string) {
    yield* sql`DELETE FROM plugin_ssh.shells WHERE id = ${uuid(id)}`;
  });

  return HostStore.of({
    all,
    put,
    rename,
    trust,
    remove,
    shells: shellsInStore,
    shell,
    pageOf,
    shellsOf,
    open,
    beginUpload,
    upload: uploadInStore,
    written,
    endUpload,
    abandoned,
    close,
  });
});

export const HostStoreLive = Layer.effect(HostStore, makeHostStore());
