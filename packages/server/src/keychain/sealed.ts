import { CallId } from "@loft/domain/CallId";
import { query } from "@loft/database/statements";
import { rows } from "@loft/database/Store";
import { now } from "@loft/database/time";
import { OAuthApp } from "@loft/domain/Connection";
import { CredentialKind, credentialRefOf } from "@loft/domain/Credential";
import { EnvironmentId } from "@loft/domain/Environment";
import { ProjectId } from "@loft/domain/Project";
import { TerminalId } from "@loft/domain/Terminal";
import { ThreadId } from "@loft/domain/Thread";
import { oauthAppSecretId } from "@loft/domain/Secret";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";

import { appPlace } from "../credentials/OAuthAppsLive.ts";
import { signInPlace } from "../credentials/startedSignIns.ts";
import { subscriptionPlace } from "../events/webhookStore.ts";
import { StoredFileId } from "../files/StoredFiles.ts";
import { archivePlace } from "../machines/archive.ts";
import { scriptPlace } from "../scripts/ScriptJournalLive.ts";
import { callPlace, outputPlace } from "../mcp/SentCallsLive.ts";
import { headersPlace, readHeaders } from "../providers/providerKeys.ts";
import { Plugins } from "../plugins/Plugins.ts";
import {
  codePlace,
  passkeyPlace,
  previousPlace,
  OWN_TLS_PLACE,
  credentialPlace,
  pluginPlace,
  PUSH_KEY_PLACE,
  storedFilePlace,
  workspaceKeyPlace,
} from "../secrets/places.ts";
import { Secrets } from "../secrets/Secrets.ts";
import { terminalPlace } from "../terminals/terminalGiven.ts";

interface Sealed {
  /** Of what it is, for whoever looks for one. */
  readonly of: string;
  /** What it was sealed for. */
  readonly place: string;
  readonly sealed: Uint8Array;
}

const asNamed = rows(Schema.Struct({ name: Schema.String, sealed: Schema.Uint8Array }));
const { name: _name, hasSecret: _hasSecret, callback: _callback, ...ofApp } = OAuthApp.fields;
const asApps = rows(Schema.Struct({ ...ofApp, sealed: Schema.Uint8Array }));

/**
 * Everything that is sealed with the server's key, by the column it is in. A new one belongs here: a test compares this
 * with the columns that the database has.
 */
export const makeSealed = Effect.fn("makeSealed")(function* () {
  const sql = yield* SqlClient.SqlClient;
  const plugins = yield* Plugins;
  const secrets = yield* Secrets;

  const scriptPayloads = (part: "input" | "answer") => {
    const column = sql(`sealed_${part}`);
    return sql`
      SELECT thread_id::text AS "threadId", call_id AS "callId", n, ${column} AS sealed
      FROM script_calls WHERE ${column} IS NOT NULL
    `.pipe(
      rows(Schema.Struct({ threadId: ThreadId, callId: CallId, n: Schema.Int, sealed: Schema.Uint8Array })),
      Effect.map((all) =>
        all.map(({ threadId, callId, n, sealed }): Sealed => ({
          of: `${callId}/${n}`,
          place: scriptPlace({ threadId, callId }, n, part),
          sealed,
        })),
      ),
    );
  };

  const columns = {
    "credentials.sealed": {
      what: "Credentials",
      rows: sql`
        SELECT name, kind, sealed FROM credentials
      `.pipe(
        rows(Schema.Struct({ name: Schema.String, kind: CredentialKind, sealed: Schema.Uint8Array })),
        Effect.map((all) =>
          all.map(({ name, kind, sealed }): Sealed => {
            const ref = credentialRefOf(name);
            return { of: ref, place: credentialPlace(ref, kind), sealed };
          }),
        ),
      ),
    },
    "logins.code": {
      what: "Login codes",
      rows: sql`SELECT name, code AS sealed FROM logins WHERE code IS NOT NULL`.pipe(
        asNamed,
        Effect.map((all) =>
          all.map(({ name, sealed }): Sealed => {
            const ref = credentialRefOf(name);
            return { of: ref, place: codePlace(ref), sealed };
          }),
        ),
      ),
    },
    "logins.passkey": {
      what: "Login passkeys",
      rows: sql`SELECT name, passkey AS sealed FROM logins WHERE passkey IS NOT NULL`.pipe(
        asNamed,
        Effect.map((all) =>
          all.map(({ name, sealed }): Sealed => {
            const ref = credentialRefOf(name);
            return { of: ref, place: passkeyPlace(ref), sealed };
          }),
        ),
      ),
    },
    "logins.previous": {
      what: "Previous login passwords",
      rows: sql`SELECT name, previous AS sealed FROM logins WHERE previous IS NOT NULL`.pipe(
        asNamed,
        Effect.map((all) =>
          all.map(({ name, sealed }): Sealed => {
            const ref = credentialRefOf(name);
            return { of: ref, place: previousPlace(ref), sealed };
          }),
        ),
      ),
    },
    "oauth_apps.sealed": {
      what: "OAuth client secrets",
      rows: sql`
        SELECT id::text, service, address, client_id AS "clientId", sealed FROM oauth_apps WHERE sealed IS NOT NULL
      `.pipe(
        asApps,
        Effect.map((all) =>
          all.map(({ id, sealed, ...app }): Sealed => ({ of: oauthAppSecretId(id), place: appPlace(app), sealed })),
        ),
      ),
    },
    "providers.headers": {
      what: "Provider headers",
      rows: sql`
        SELECT name, headers AS sealed FROM providers WHERE headers IS NOT NULL
      `.pipe(
        asNamed,
        Effect.map((all) => all.map(({ name, sealed }): Sealed => ({ of: name, place: headersPlace(name), sealed }))),
      ),
    },
    "subscriptions.hook_secret": {
      what: "Webhook secrets for events",
      rows: sql`
        SELECT id::text, hook_key::text AS key, hook_secret AS sealed FROM subscriptions WHERE hook_secret IS NOT NULL
      `.pipe(
        rows(Schema.Struct({ id: Schema.String, key: Schema.String, sealed: Schema.Uint8Array })),
        Effect.map((all) =>
          all.map(({ id, key, sealed }): Sealed => ({ of: id, place: subscriptionPlace(key), sealed })),
        ),
      ),
    },
    "workspace_keys.sealed": {
      what: "Keys for project files",
      rows: sql`
        SELECT project_id::text AS id, sealed FROM workspace_keys
      `.pipe(
        rows(Schema.Struct({ id: ProjectId, sealed: Schema.Uint8Array })),
        Effect.map((all) => all.map(({ id, sealed }): Sealed => ({ of: id, place: workspaceKeyPlace(id), sealed }))),
      ),
    },
    "stored_files.key": {
      what: "Keys for files in threads",
      rows: sql`
        SELECT id::text, key AS sealed FROM stored_files
      `.pipe(
        rows(Schema.Struct({ id: StoredFileId, sealed: Schema.Uint8Array })),
        Effect.map((all) => all.map(({ id, sealed }): Sealed => ({ of: id, place: storedFilePlace(id), sealed }))),
      ),
    },
    "machines.archive": {
      what: "Keys for sandbox archives",
      rows: sql`
        SELECT environment_id::text AS id, decode(archive->>'key', 'base64') AS sealed
        FROM machines WHERE archive IS NOT NULL
      `.pipe(
        rows(Schema.Struct({ id: EnvironmentId, sealed: Schema.Uint8Array })),
        Effect.map((all) => all.map(({ id, sealed }): Sealed => ({ of: id, place: archivePlace(id), sealed }))),
      ),
    },
    "terminals.sealed": {
      what: "Credentials given to running commands",
      rows: sql`
        SELECT id::text, sealed FROM terminals WHERE sealed IS NOT NULL
      `.pipe(
        rows(Schema.Struct({ id: TerminalId, sealed: Schema.Uint8Array })),
        Effect.map((all) => all.map(({ id, sealed }): Sealed => ({ of: id, place: terminalPlace(id), sealed }))),
      ),
    },
    "mcp_calls.sealed": {
      what: "Open questions from MCP servers",
      rows: sql`
        SELECT thread_id::text AS "threadId", call_id AS "callId", sealed FROM mcp_calls WHERE sealed IS NOT NULL
      `.pipe(
        rows(Schema.Struct({ threadId: ThreadId, callId: CallId, sealed: Schema.Uint8Array })),
        Effect.map((all) =>
          all.map(({ threadId, callId, sealed }): Sealed => ({
            of: callId,
            place: callPlace({ threadId, callId }),
            sealed,
          })),
        ),
      ),
    },
    "mcp_calls.sealed_output": {
      what: "Tool output for running scripts",
      rows: sql`
        SELECT thread_id::text AS "threadId", call_id AS "callId", sealed_output AS sealed FROM mcp_calls WHERE sealed_output IS NOT NULL
      `.pipe(
        rows(Schema.Struct({ threadId: ThreadId, callId: CallId, sealed: Schema.Uint8Array })),
        Effect.map((all) =>
          all.map(({ threadId, callId, sealed }): Sealed => ({
            of: callId,
            place: outputPlace({ threadId, callId }),
            sealed,
          })),
        ),
      ),
    },
    "script_calls.sealed_input": { what: "Arguments of running scripts", rows: scriptPayloads("input") },
    "script_calls.sealed_answer": { what: "Answers to running scripts", rows: scriptPayloads("answer") },
    "push_keys.sealed": {
      what: "Notification key",
      rows: sql`
        SELECT public AS name, sealed FROM push_keys
      `.pipe(
        asNamed,
        Effect.map((all) => all.map(({ name, sealed }): Sealed => ({ of: name, place: PUSH_KEY_PLACE, sealed }))),
      ),
    },
    "own_tls.sealed": {
      what: "Loft's HTTPS key",
      rows: sql`
        SELECT 'own-tls-' || number AS name, sealed FROM own_tls
      `.pipe(
        asNamed,
        Effect.map((all) => all.map(({ name, sealed }): Sealed => ({ of: name, place: OWN_TLS_PLACE, sealed }))),
      ),
    },
    "sign_ins.sealed": {
      what: "Sign-ins in progress",
      rows: now.pipe(
        Effect.flatMap(
          (time) =>
            sql`SELECT state_hash AS hash, sealed FROM sign_ins WHERE created_at >= ${time} - interval '1 hour'`,
        ),
        rows(Schema.Struct({ hash: Schema.String, sealed: Schema.Uint8Array })),
        Effect.map((all) => all.map(({ hash, sealed }): Sealed => ({ of: hash, place: signInPlace(hash), sealed }))),
      ),
    },
  } as const;

  type Column = keyof typeof columns;

  /** What the server's key makes of each; none where it does not open. */
  const opened = Effect.fnUntraced(function* (column: Column) {
    const all = yield* query(columns[column].rows);
    return new Map(
      yield* Effect.forEach(all, ({ of, place, sealed }) =>
        Effect.map(Effect.option(secrets.open(sealed, place)), (value) => [of, value] as const),
      ),
    );
  });

  return {
    columns: Effect.map(plugins.sealed, (all) => [...Object.keys(columns), ...all.flatMap((one) => one.columns)]),
    opened,
    headers: Effect.map(
      opened("providers.headers"),
      (all) =>
        new Map(
          [...all].map(([name, text]) => [
            name,
            Option.map(
              Option.flatMap(text, (one) => readHeaders(Redacted.value(one))),
              (headers) => Object.values(headers),
            ),
          ]),
        ),
    ),
    /** How many there are of each kind, and how many of those do not open. */
    counts: Effect.gen(function* () {
      const ofPlugins = (yield* plugins.sealed).map(({ plugin, what, list }) => ({
        what,
        found: Effect.map(list, (all) =>
          all.map(({ name, sealed }): Sealed => ({ of: name, place: pluginPlace(plugin, name), sealed })),
        ),
      }));
      const own = Object.values(columns).map(({ what, rows: found }) => ({ what, found: query(found) }));
      return yield* Effect.forEach(
        [...own, ...ofPlugins],
        Effect.fnUntraced(function* ({ what, found }) {
          const all = yield* found;
          const closed = yield* Effect.filter(all, ({ place, sealed }) =>
            Effect.map(Effect.option(secrets.open(sealed, place)), Option.isNone),
          );
          return { what, count: all.length, closed: closed.length };
        }),
      );
    }).pipe(Effect.map((all) => all.filter(({ count }) => count > 0))),
  };
});
