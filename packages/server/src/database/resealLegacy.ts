import { rows, uuid } from "@loft/database/Store";
import { ServiceId } from "@loft/domain/Connection";
import { credentialRefOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { compat } from "@loft/utils/Compat";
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
const decodeLegacyFlat = Schema.decodeUnknownOption(LegacyFlatOAuth, { onExcessProperty: "error" });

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
const encodeTaggedOAuth = Schema.encodeOption(Schema.fromJsonString(TaggedOAuth));

const convertFlatOAuth = (
  opened: Redacted.Redacted,
):
  | { readonly _tag: "Skip" }
  | { readonly _tag: "Unrecognized" }
  | { readonly _tag: "Converted"; readonly value: Redacted.Redacted } => {
  const raw = decodeJsonObject(Redacted.value(opened));
  if (Option.isNone(raw)) {
    return { _tag: "Unrecognized" };
  }
  if (Object.hasOwn(raw.value, "renewal")) {
    return { _tag: "Skip" };
  }

  const flat = decodeLegacyFlat(raw.value);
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

  const json = encodeTaggedOAuth({ _tag: "OAuth", accessToken, refreshToken, expiresAt, renewal });
  return Option.isSome(json) ? { _tag: "Converted", value: Redacted.make(json.value) } : { _tag: "Unrecognized" };
};

const resealLegacy = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const secrets = yield* Secrets;
  const skipped = { unreadableWorkspaceKeys: 0, unreadableOAuth: 0, unrecognizedOAuth: 0, changed: 0 };

  const workspaceKeys = yield* asWorkspaceKeys(sql`SELECT project_id::text AS id, sealed FROM workspace_keys`);
  for (const { id, sealed } of workspaceKeys) {
    const place = workspaceKeyPlace(id);
    if (yield* Effect.isSuccess(secrets.open(sealed, place))) {
      continue;
    }

    const opened = yield* Effect.option(secrets.open(sealed, ""));
    if (Option.isNone(opened)) {
      skipped.unreadableWorkspaceKeys++;
      continue;
    }

    const resealed = yield* secrets.seal(opened.value, place);
    const updated = yield* sql`
      UPDATE workspace_keys SET sealed = ${resealed} WHERE project_id = ${uuid(id)} AND sealed = ${sealed} RETURNING 1
    `;
    if (updated.length === 0) {
      skipped.changed++;
    }
  }

  const oauthRows = yield* asOAuth(sql`SELECT name, sealed FROM credentials WHERE kind = 'oauth'`);
  for (const { name, sealed } of oauthRows) {
    const place = credentialPlace(credentialRefOf(name), "oauth");
    const opened = yield* Effect.option(secrets.open(sealed, place));
    if (Option.isNone(opened)) {
      skipped.unreadableOAuth++;
      continue;
    }

    const result = convertFlatOAuth(opened.value);
    if (result._tag === "Skip") {
      continue;
    }
    if (result._tag === "Unrecognized") {
      skipped.unrecognizedOAuth++;
      continue;
    }

    const resealed = yield* secrets.seal(result.value, place);
    const updated = yield* sql`
      UPDATE credentials SET sealed = ${resealed} WHERE name = ${name} AND sealed = ${sealed} RETURNING 1
    `;
    if (updated.length === 0) {
      skipped.changed++;
    }
  }

  if (Object.values(skipped).some((count) => count > 0)) {
    yield* Effect.logWarning("Skipped rows while upgrading workspace keys and OAuth credentials", skipped);
  }
});

export const resealLegacyUpgrades = compat(
  {
    since: "0.1.0-nightly.20261231",
    kind: "upgrade",
    description:
      "Bind workspace_keys to projects and convert flat OAuth credentials from all 20261231 nightlies through 3109037a",
    removeWhen:
      "All supported databases and backups have been converted or have a separate converter, and no old writer can return",
  },
  [
    { name: "reseal-legacy-v2", kind: "upgrade", run: resealLegacy },
    // On rollback, a615ff52 must not run its old converter over fields it would discard.
    { name: "reseal-legacy", kind: "upgrade", run: Effect.void },
  ],
);
