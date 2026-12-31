import { query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { STORES } from "@loft/domain/Credential";
import { ProjectId } from "@loft/domain/Project";
import { ThreadId } from "@loft/domain/Thread";
import type { ZoneId } from "@loft/domain/Zone";
import * as Clock from "effect/Clock";
import * as Digest from "effect/crypto/Digest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { Auth } from "../auth/Auth.ts";
import { Catalog } from "../catalog/Catalog.ts";
import { Connections } from "../credentials/Connections.ts";
import { CredentialPlaces } from "../credentials/CredentialPlaces.ts";
import { Credentials } from "../credentials/Credentials.ts";
import { GivenCredentials } from "../credentials/GivenCredentials.ts";
import { CredentialUses } from "../credentials/CredentialUses.ts";
import { Subscriptions } from "../events/Subscriptions.ts";
import { Providers } from "../providers/Providers.ts";
import { OwnTls } from "../secrets/OwnTls.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { Plugins } from "../plugins/Plugins.ts";
import { Projects } from "../projects/Projects.ts";
import { clientsFound } from "./found/clients.ts";
import { credentialsFound } from "./found/credentials.ts";
import type { Opened } from "./found/credentials.ts";
import { compared } from "./found/Found.ts";
import type { Uses } from "./found/Found.ts";
import { headersFound } from "./found/headers.ts";
import { placedFound } from "./found/placed.ts";
import { PASSWORD, tokensFound } from "./found/signingIn.ts";
import { variablesFound, variablesSet } from "./found/variables.ts";
import { eventHooksFound, pluginHooksFound } from "./found/webhooks.ts";
import { makeSealed } from "./sealed.ts";
import { SecretList } from "./SecretList.ts";
import { makeUsers } from "./users.ts";

const asPlaces = rows(Schema.Struct({ id: ThreadId, projectId: ProjectId }));
const asHashes = rows(Schema.Struct({ id: Schema.String, hash: Schema.String }));

export const makeSecretList = Effect.fn("makeSecretList")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const digest = yield* Digest.Digest;
  const auth = yield* Auth;
  const catalog = yield* Catalog;
  const connections = yield* Connections;
  const credentials = yield* Credentials;
  const given = yield* GivenCredentials;
  const elsewhere = yield* CredentialPlaces;
  const providers = yield* Providers;
  const secrets = yield* Secrets;
  const ownTls = yield* OwnTls;
  const subscriptions = yield* Subscriptions;
  const uses = yield* CredentialUses;
  const plugins = yield* Plugins;
  const projects = yield* Projects;
  const sealed = yield* makeSealed();
  const users = yield* makeUsers();
  const variables = yield* variablesSet(providers.variables);

  /** The zones of all threads that something was used for. */
  const zonesOfThreads = Effect.fnUntraced(function* (used: Uses) {
    const threads = [...new Set([...used.values()].flat().flatMap(({ threadId }) => threadId ?? []))];
    if (threads.length === 0) {
      return new Map<ThreadId, ZoneId>();
    }
    const places = yield* query(
      asPlaces(sql`SELECT id::text, project_id::text AS "projectId" FROM threads WHERE ${sql.in("id", threads)}`),
    );
    const zones = new Map(
      (yield* projects.some(places.map((one) => one.projectId))).map((one) => [one.id, one.zoneId]),
    );
    return new Map(
      places.flatMap(({ id, projectId }) => {
        const zoneId = zones.get(projectId);
        return zoneId === undefined ? [] : [[id, zoneId] as const];
      }),
    );
  });

  return SecretList.of({
    all: Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      const used = yield* uses.all;
      const ofModels = yield* providers.list;
      const signedIn = yield* connections.known;
      const opened = yield* Effect.forEach(yield* credentials.list, (credential) =>
        Effect.map(Effect.result(credentials.read(credential.ref)), (value): Opened => ({ ...credential, value })),
      );
      const usersOf = yield* users.asked;
      const madeBy = new Map(
        opened.flatMap(({ ref, value }) =>
          Result.isSuccess(value) && value.success._tag === "OAuth" && value.success.renewal._tag === "Service"
            ? [[ref, value.success.renewal.grant] as const]
            : [],
        ),
      );
      const hashes = yield* query(
        asHashes(sql`
          SELECT id::text, hash FROM api_tokens UNION ALL SELECT id::text, hash FROM limited_tokens
        `),
      );
      return {
        stores: STORES,
        secrets: compared([
          ...(yield* credentialsFound(opened, {
            used,
            grants: yield* given.all,
            usersOf,
            zones: yield* catalog.zones,
            zonesOfThreads: yield* zonesOfThreads(used),
            now,
          })),
          ...placedFound(yield* elsewhere.placed, used, usersOf),
          ...(yield* headersFound(ofModels, yield* sealed.headers, used)),
          ...(yield* pluginHooksFound(yield* plugins.hooks.list)),
          ...eventHooksFound(yield* subscriptions.list, yield* sealed.opened("subscriptions.hook_secret")),
          ...(yield* clientsFound({
            ...signedIn,
            opened: yield* sealed.opened("oauth_apps.sealed"),
            used,
            madeBy,
          })),
          ...tokensFound(yield* auth.tokens, new Map(hashes.map(({ id, hash }) => [id, hash])), now),
          ...(yield* variablesFound(variables, ofModels, used)),
          ...((yield* auth.status("")).password ? [PASSWORD] : []),
        ]),
      };
    }).pipe(Effect.provideService(Digest.Digest, digest), Effect.withSpan("SecretList.all")),
    serverKey: Effect.gen(function* () {
      return {
        ...(yield* secrets.file),
        answersTls: (yield* ownTls.now) !== undefined,
        pin: (yield* ownTls.offered) ?? null,
        seals: yield* sealed.counts,
      };
    }).pipe(Effect.withSpan("SecretList.serverKey")),
  });
});

export const SecretListLive = Layer.effect(SecretList, makeSecretList());
