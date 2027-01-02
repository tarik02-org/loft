import { millisOf, rows, uuid } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { query } from "@loft/database/statements";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

import { LASTING, Part, Vault, VaultId } from "../Vault.ts";
import type { Lasting, ChangeVault } from "../Vault.ts";
import { VaultStore } from "./VaultStore.ts";
import type { NewVault, StoredLogin } from "./VaultStore.ts";
import type { Zones } from "@loft/domain/Zones";
import { setZones, zonesOf } from "@loft/database/zones";

const asVaults = rows(Vault);
const asSessions = rows(Schema.Struct({ session: Schema.Uint8Array }));
const asParts = rows(Schema.Struct({ part: Schema.NullOr(Part) }));
const asVaultIds = rows(Schema.Struct({ id: VaultId }));
const asLogins = rows(Schema.Struct({ itemId: Schema.String, name: Schema.String, known: Schema.Uint8Array }));
const encodeJson = Schema.encodeSync(Schema.fromJsonString(Schema.Json));

const ZONED = {
  table: "plugin_bitwarden.vaults",
  id: "id",
  named: "plugin_bitwarden.vault_zones",
  whose: "vault_id",
};

export const makeVaultStore = Effect.fn("makeVaultStore")(function* () {
  const sql = yield* SqlClient.SqlClient;

  const isOpen = (time: Statement.Fragment) => sql`v.session IS NOT NULL AND (v.until IS NULL OR v.until > ${time})`;
  const untilOf = (time: Statement.Fragment, lasting: Lasting) => {
    const { hours } = LASTING[lasting];
    return hours === null ? sql`NULL` : sql`${time} + make_interval(hours => ${hours})`;
  };

  const putZones = (id: VaultId, zones: Zones) =>
    Effect.provideService(Effect.orDie(setZones(ZONED, id, zones)), SqlClient.SqlClient, sql);

  const list = Effect.flatMap(now, (time) =>
    sql`
      SELECT v.id::text, v.name, v.address, v.email, v.part, v.is_chosen AS "isChosen", v.may_write AS "mayWrite",
        ${zonesOf(sql, ZONED, "v")} AS zones, v.lasting, (${isOpen(time)}) AS "isOpen",
        CASE WHEN ${isOpen(time)} THEN ${millisOf(sql, "v.until")} END AS until, v.problem,
        (SELECT count(*)::int FROM plugin_bitwarden.logins l WHERE l.vault_id = v.id) AS logins
      FROM plugin_bitwarden.vaults v ORDER BY v.created_at
    `.pipe(asVaults, query),
  );

  const sessionOf = Effect.fn("VaultStore.sessionOf")((id: VaultId) =>
    now.pipe(
      Effect.flatMap(
        (time) => sql`SELECT v.session FROM plugin_bitwarden.vaults v WHERE v.id = ${uuid(id)} AND ${isOpen(time)}`,
      ),
      asSessions,
      query,
      Effect.map(([row]) => row?.session),
    ),
  );

  const add = Effect.fnUntraced(
    function* ({ id, name, address, email, zones, lasting, session }: NewVault) {
      const time = yield* now;
      yield* sql`
        INSERT INTO plugin_bitwarden.vaults (id, name, address, email, lasting, session, until, created_at)
        VALUES (${uuid(id)}, ${name}, ${address}, ${email}, ${lasting}, ${session},
          ${untilOf(time, lasting)}, ${time})
      `;
      yield* putZones(id, zones);
    },
    sql.withTransaction,
    query,
  );

  const change = Effect.fnUntraced(
    function* ({ id, part, mayWrite, zones }: ChangeVault) {
      const changed = yield* sql`
        UPDATE plugin_bitwarden.vaults SET
          part = ${part === null ? null : encodeJson(part)}::text::jsonb, is_chosen = true, may_write = ${mayWrite}
        WHERE id = ${uuid(id)} RETURNING id
      `;
      if (changed.length > 0) {
        yield* putZones(id, zones);
      }
    },
    sql.withTransaction,
    query,
  );

  const unlock = Effect.fn("VaultStore.unlock")((id: VaultId, session: Uint8Array, lasting: Lasting) =>
    Effect.flatMap(now, (time) =>
      Effect.asVoid(
        query(sql`
          UPDATE plugin_bitwarden.vaults
          SET session = ${session}, until = ${untilOf(time, lasting)}, lasting = ${lasting} WHERE id = ${uuid(id)}
        `),
      ),
    ),
  );

  const lock = Effect.fn("VaultStore.lock")((id: VaultId) =>
    Effect.asVoid(query(sql`UPDATE plugin_bitwarden.vaults SET session = NULL, until = NULL WHERE id = ${uuid(id)}`)),
  );

  const lockOver = Effect.flatMap(now, (time) =>
    sql`
      UPDATE plugin_bitwarden.vaults SET session = NULL, until = NULL
      WHERE session IS NOT NULL AND until <= ${time} RETURNING id::text
    `.pipe(
      asVaultIds,
      query,
      Effect.map((all) => all.map(({ id }) => id)),
    ),
  );

  const remove = Effect.fn("VaultStore.remove")((id: VaultId) =>
    Effect.map(
      query(sql`DELETE FROM plugin_bitwarden.vaults WHERE id = ${uuid(id)} RETURNING 1`),
      ({ length }) => length > 0,
    ),
  );

  const holdsPart = Effect.fnUntraced(function* (id: VaultId, part: Part | null) {
    const [found] = yield* sql`SELECT part FROM plugin_bitwarden.vaults WHERE id = ${uuid(id)} FOR UPDATE`.pipe(
      asParts,
      query,
    );
    return found !== undefined && found.part?.kind === part?.kind && found.part?.id === part?.id;
  });

  const noteProblem = Effect.fn("VaultStore.noteProblem")((id: VaultId, words: string | null) =>
    Effect.asVoid(
      query(sql`
        UPDATE plugin_bitwarden.vaults SET problem = ${words}
        WHERE id = ${uuid(id)} AND problem IS DISTINCT FROM ${words}
      `),
    ),
  );

  const loginsOf = Effect.fn("VaultStore.loginsOf")((id: VaultId) =>
    sql`
      SELECT item_id AS "itemId", name, known FROM plugin_bitwarden.logins WHERE vault_id = ${uuid(id)} ORDER BY name
    `.pipe(asLogins, query),
  );

  const putLogin = Effect.fn("VaultStore.putLogin")((id: VaultId, { itemId, name, known }: StoredLogin) =>
    Effect.asVoid(
      query(sql`
        INSERT INTO plugin_bitwarden.logins (vault_id, item_id, name, known)
        VALUES (${uuid(id)}, ${itemId}, ${name}, ${known})
        ON CONFLICT (vault_id, item_id) DO UPDATE SET known = excluded.known
      `),
    ),
  );

  const keepLogins = Effect.fn("VaultStore.keepLogins")((id: VaultId, itemIds: ReadonlyArray<string>) =>
    Effect.asVoid(
      query(sql`
        DELETE FROM plugin_bitwarden.logins WHERE vault_id = ${uuid(id)}
          AND NOT (item_id IN (SELECT jsonb_array_elements_text(${encodeJson(itemIds)}::text::jsonb)))
      `),
    ),
  );

  return VaultStore.of({
    list,
    sessionOf,
    add,
    change,
    unlock,
    lock,
    lockOver,
    remove,
    holdsPart,
    noteProblem,
    loginsOf,
    putLogin,
    keepLogins,
  });
});

export const VaultStoreLive = Layer.effect(VaultStore, makeVaultStore());
