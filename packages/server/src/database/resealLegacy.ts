import { rows, uuid } from "@loft/database/Store";
import { credentialRefOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { credentialPlace, workspaceKeyPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";

const asWorkspaceKeys = rows(Schema.Struct({ id: ProjectId, sealed: Schema.Uint8Array }));
const asOAuth = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));

const JsonObject = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json));
const decodeJsonObject = Schema.decodeUnknownOption(JsonObject);

const FLAT_OAUTH_KEYS = new Set(["_tag", "accessToken", "refreshToken", "expiresAt", "origin", "grant", "over"]);

const isObject = (value: Schema.Json | undefined): value is Readonly<Record<string, Schema.Json>> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const convertFlatOAuth = (
  raw: Readonly<Record<string, Schema.Json>>,
):
  | { readonly _tag: "Skip" }
  | { readonly _tag: "Unrecognized" }
  | { readonly _tag: "Converted"; readonly json: string } => {
  const { _tag, accessToken, refreshToken, expiresAt, origin, grant, over } = raw;
  if (_tag !== "OAuth" || Object.hasOwn(raw, "renewal")) {
    return { _tag: "Skip" };
  }
  const hasOnlyKnownKeys = Object.keys(raw).every((key) => FLAT_OAUTH_KEYS.has(key));
  const validTokens =
    typeof accessToken === "string" &&
    (refreshToken === null || typeof refreshToken === "string") &&
    (expiresAt === null || (typeof expiresAt === "number" && Number.isFinite(expiresAt)));
  const validGrant = grant === undefined || isObject(grant);
  const validOrigin = origin === undefined || isObject(origin);
  const validOver = over === undefined || typeof over === "string";
  if (!hasOnlyKnownKeys || !validTokens || !validGrant || !validOrigin || !validOver) {
    return { _tag: "Unrecognized" };
  }

  const renewal =
    grant !== undefined
      ? { _tag: "Service", grant, over: over ?? null }
      : origin !== undefined
        ? { _tag: "McpServer", origin }
        : { _tag: "Nobody" };

  return {
    _tag: "Converted",
    json: JSON.stringify({ _tag: "OAuth", accessToken, refreshToken, expiresAt, renewal }),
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
    const resealed = yield* secrets.seal(Redacted.make(result.json), place);
    yield* sql`UPDATE credentials SET sealed = ${resealed} WHERE name = ${name} AND sealed = ${sealed}`;
  }
});
