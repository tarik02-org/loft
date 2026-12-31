import { rows, uuid } from "@loft/database/Store";
import { credentialRefOf } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { CredentialValue, OAuthOrigin, ServiceGrant } from "../credentials/value.ts";
import type { OAuthValue } from "../credentials/value.ts";
import { credentialPlace, workspaceKeyPlace } from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";

const Secret = Schema.RedactedFromValue(Schema.String);
const asWorkspaceKeys = rows(Schema.Struct({ id: ProjectId, sealed: Schema.Uint8Array }));
const asOAuth = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));

const CurrentValue = Schema.fromJsonString(CredentialValue);
const decodeCurrent = Schema.decodeUnknownOption(CurrentValue);
const encodeCurrent = Schema.encodeEffect(CurrentValue);

const LegacyFlatOAuth = Schema.fromJsonString(
  Schema.TaggedStruct("OAuth", {
    accessToken: Secret,
    refreshToken: Schema.NullOr(Secret),
    expiresAt: Schema.NullOr(Schema.Finite),
    origin: Schema.optionalKey(OAuthOrigin),
    grant: Schema.optionalKey(ServiceGrant),
    over: Schema.optionalKey(Schema.String),
  }),
);
const decodeLegacyOAuth = Schema.decodeUnknownOption(LegacyFlatOAuth);

const toTaggedOAuth = ({ origin, grant, over, ...rest }: typeof LegacyFlatOAuth.Type): OAuthValue => ({
  ...rest,
  renewal:
    grant !== undefined
      ? { _tag: "Service", grant, over: over ?? null }
      : origin !== undefined
        ? { _tag: "McpServer", origin }
        : { _tag: "Nobody" },
});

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
    const text = Redacted.value(opened.value);
    if (Option.isSome(decodeCurrent(text))) {
      continue;
    }
    const legacy = decodeLegacyOAuth(text);
    if (Option.isNone(legacy)) {
      continue;
    }
    const encoded = yield* Effect.orDie(encodeCurrent(toTaggedOAuth(legacy.value)));
    const resealed = yield* secrets.seal(Redacted.make(encoded), place);
    yield* sql`UPDATE credentials SET sealed = ${resealed} WHERE name = ${name} AND sealed = ${sealed}`;
  }
});
