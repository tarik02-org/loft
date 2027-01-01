import { rows, uuid } from "@loft/database/Store";
import type { UpgradeTask } from "@loft/database/upgrades";
import { ServiceId } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { compat } from "@loft/utils/Compat";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import type * as SqlError from "effect/sql/SqlError";

import { credentialPlace, workspaceKeyPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";

const asWorkspaceKeys = rows(Schema.Struct({ id: ProjectId, sealed: Schema.Uint8Array }));
const asOAuth = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));

const JsonObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const decodeJsonObject = Schema.decodeUnknownOption(JsonObject);

const LegacyGrant = Schema.Struct({
  service: ServiceId,
  address: Schema.String,
  tokenUrl: Schema.String,
  clientId: Schema.String,
  secretIn: Schema.Literals(["post", "basic"]),
  rotates: Schema.Boolean,
  scopes: Schema.optionalKey(Schema.Array(Schema.String)),
  opens: Schema.optionalKey(Schema.Array(Schema.String)),
});

const LegacyOrigin = Schema.Struct({
  issuer: Schema.String,
  clientId: Schema.String,
  clientSecret: Schema.NullOr(Schema.String),
  authMethod: Schema.NullOr(Schema.String),
  redirectUrl: Schema.String,
  scope: Schema.NullOr(Schema.String),
  resource: Schema.NullOr(Schema.String),
});

const LegacyFlatOAuth = Schema.TaggedStruct("OAuth", {
  accessToken: Schema.String,
  refreshToken: Schema.NullOr(Schema.String),
  expiresAt: Schema.NullOr(Schema.Finite),
  origin: Schema.optionalKey(LegacyOrigin),
  grant: Schema.optionalKey(LegacyGrant),
  over: Schema.optionalKey(Schema.String),
});
const decodeLegacyFlat = Schema.decodeUnknownOption(LegacyFlatOAuth);

const LegacyRenewal = Schema.Union([
  Schema.TaggedStruct("Service", { grant: LegacyGrant, over: Schema.NullOr(Schema.String) }),
  Schema.TaggedStruct("McpServer", { origin: LegacyOrigin }),
  Schema.TaggedStruct("Nobody", {}),
]);
const TaggedOAuth = Schema.TaggedStruct("OAuth", {
  accessToken: Schema.String,
  refreshToken: Schema.NullOr(Schema.String),
  expiresAt: Schema.NullOr(Schema.Finite),
  renewal: LegacyRenewal,
});
const encodeTaggedOAuth = Schema.encodeEffect(Schema.fromJsonString(TaggedOAuth));

const FLAT_OAUTH_KEYS = new Set(["_tag", "accessToken", "refreshToken", "expiresAt", "origin", "grant", "over"]);

const convertFlatOAuth = (
  raw: Readonly<Record<string, Schema.Json>>,
):
  | { readonly _tag: "Skip" }
  | { readonly _tag: "Unrecognized" }
  | { readonly _tag: "Converted"; readonly value: typeof TaggedOAuth.Type } => {
  if (Object.hasOwn(raw, "renewal")) {
    return { _tag: "Skip" };
  }
  if (!Object.keys(raw).every((key) => FLAT_OAUTH_KEYS.has(key))) {
    return { _tag: "Unrecognized" };
  }
  const flat = decodeLegacyFlat(raw);
  if (Option.isNone(flat)) {
    return { _tag: "Unrecognized" };
  }
  const { accessToken, refreshToken, expiresAt, origin, grant, over } = flat.value;
  if ((grant !== undefined && origin !== undefined) || (grant === undefined && over !== undefined)) {
    return { _tag: "Unrecognized" };
  }

  const renewal: typeof LegacyRenewal.Type =
    grant !== undefined
      ? { _tag: "Service", grant, over: over ?? null }
      : origin !== undefined
        ? { _tag: "McpServer", origin }
        : { _tag: "Nobody" };

  return {
    _tag: "Converted",
    value: { _tag: "OAuth", accessToken, refreshToken, expiresAt, renewal },
  };
};

/** Re-seals pre-bound workspace keys and flat OAuth credentials once on startup so no existing data breaks. */
export const resealLegacy = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;

  const workspaceKeys = yield* asWorkspaceKeys(sql`SELECT project_id::text AS id, sealed FROM workspace_keys`);
  for (const { id, sealed } of workspaceKeys) {
    const place = workspaceKeyPlace(id);
    if (yield* Effect.isSuccess(secrets.open(sealed, place))) {
      continue;
    }
    const opened = yield* Effect.option(secrets.open(sealed, ""));
    if (Option.isNone(opened)) {
      continue;
    }
    const resealed = yield* secrets.seal(opened.value, place);
    yield* sql`UPDATE workspace_keys SET sealed = ${resealed} WHERE project_id = ${uuid(id)} AND sealed = ${sealed}`;
  }

  const oauthRows = yield* asOAuth(sql`SELECT name, sealed FROM credentials WHERE kind = 'oauth'`);
  for (const { name, sealed } of oauthRows) {
    const place = credentialPlace(credentialRefOf(name), "oauth");
    const opened = yield* Effect.option(secrets.open(sealed, place));
    if (Option.isNone(opened)) {
      continue;
    }
    const raw = decodeJsonObject(Redacted.value(opened.value));
    if (Option.isNone(raw)) {
      yield* Effect.logWarning("Skipped unrecognized sealed OAuth credential during startup migration", { name });
      continue;
    }
    const result = convertFlatOAuth(raw.value);
    if (result._tag === "Unrecognized") {
      yield* Effect.logWarning("Skipped unrecognized sealed OAuth credential during startup migration", { name });
      continue;
    }
    if (result._tag === "Skip") {
      continue;
    }
    const json = yield* Effect.orDie(encodeTaggedOAuth(result.value));
    const resealed = yield* secrets.seal(Redacted.make(json), place);
    yield* sql`UPDATE credentials SET sealed = ${resealed} WHERE name = ${name} AND sealed = ${sealed}`;
  }
});

/** One-shot upgrade registration for `resealLegacy`, tracked in `applied_upgrades` as `core:reseal-legacy`. */
export const resealLegacyUpgrade: UpgradeTask<SqlError.SqlError, SqlClient.SqlClient | Secrets> = compat(
  {
    since: "0.1.0-nightly.20261231",
    kind: "upgrade",
    description: "Re-seals pre-bound workspace keys and flat OAuth credentials once on startup",
    removeWhen: "Once all databases created before 2026-12-31 have booted at least once",
  },
  {
    name: "reseal-legacy",
    kind: "upgrade",
    run: resealLegacy,
  },
);
