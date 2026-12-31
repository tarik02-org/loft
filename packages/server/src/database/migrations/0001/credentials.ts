import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** The keychain. What is `sealed` is encrypted with the server's key, and bound to its row. */
export const credentials = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // The place of a sealed one has its name and kind. `renewal` is who renews the token now, over all servers on this
  // database, and until when at most; `not_renewed` why the last renewal came to nothing. With `thread_id` it is only
  // for that thread, and gone with it. `made_as` is the ID of the request that made it: the same one may come twice,
  // and finds it by that.
  yield* sql`
    CREATE TABLE credentials (
      name text PRIMARY KEY,
      kind text NOT NULL CHECK (kind IN ('secret', 'login', 'oauth', 'ssh', 'age', 'gpg')),
      description text NOT NULL,
      sealed bytea NOT NULL,
      created_at timestamptz NOT NULL,
      renewal uuid,
      renewal_until timestamptz,
      not_renewed text,
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      made_as uuid,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE INDEX credentials_of_thread ON credentials (thread_id)`;

  // What a login has beside its name and password: the sites it is good for, and what codes that change are made of, the
  // password that it had before, for a while, as a site may not have taken the new one, and its passkey, all sealed.
  yield* sql`
    CREATE TABLE logins (
      name text PRIMARY KEY REFERENCES credentials (name) ON DELETE CASCADE,
      sites jsonb NOT NULL DEFAULT '[]',
      code bytea,
      previous bytea,
      previous_at timestamptz,
      passkey bytea,
      passkey_at timestamptz
    )
  `;

  yield* sql`
    CREATE TABLE credential_zones (
      name text REFERENCES credentials (name) ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (name, zone_id)
    )
  `;

  // A short history. `secret` is a `SecretId`. A row is all uses by the same that followed each other closely:
  // `CredentialUses` says how closely, and how many rows are kept.
  yield* sql`
    CREATE TABLE credential_uses (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      secret text NOT NULL,
      by text NOT NULL,
      place text NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      first_at timestamptz NOT NULL,
      last_at timestamptz NOT NULL,
      count integer NOT NULL DEFAULT 1
    )
  `;
  yield* sql`CREATE INDEX credential_uses_by_secret ON credential_uses (secret, last_at DESC)`;
  yield* sql`CREATE INDEX credential_uses_by_thread ON credential_uses (thread_id)`;

  // Those that agents of a thread may use without asking, until that is taken back.
  yield* sql`
    CREATE TABLE thread_credentials (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      name text REFERENCES credentials (name) ON DELETE CASCADE,
      given_at timestamptz NOT NULL,
      PRIMARY KEY (thread_id, name)
    )
  `;
  yield* sql`CREATE INDEX thread_credentials_by_name ON thread_credentials (name)`;

  // Which of the credentials are from signing in to a service, and as whom.
  yield* sql`
    CREATE TABLE connections (
      name text PRIMARY KEY REFERENCES credentials (name) ON DELETE CASCADE,
      service text NOT NULL,
      address text NOT NULL,
      method text NOT NULL,
      login text
    )
  `;

  // What Loft is registered as at services, with several at one address. Without a name one is called after where it is,
  // for which the plugin of the service is asked. The place of a sealed secret has the service, the address and the
  // client ID.
  yield* sql`
    CREATE TABLE oauth_apps (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text,
      service text NOT NULL,
      address text NOT NULL,
      client_id text NOT NULL,
      sealed bytea,
      callback text,
      created_at timestamptz NOT NULL,
      UNIQUE (service, address, client_id)
    )
  `;

  // Services that no plugin knows, as a person has described them. The ID is made from the addresses, so that none can
  // become another one below the secrets and tokens it is told.
  yield* sql`
    CREATE TABLE other_services (
      id text PRIMARY KEY,
      name text NOT NULL,
      authorize_url text NOT NULL,
      token_url text NOT NULL,
      scopes text[] NOT NULL,
      pkce boolean NOT NULL,
      secret_in text NOT NULL,
      who_url text,
      who_field text,
      created_at timestamptz NOT NULL
    )
  `;

  // Those on a page of somebody else that wait for the person to come back, to an MCP server or, without one, to a
  // service. A row is taken once, by the browser that started it; both are known by hashes only.
  yield* sql`
    CREATE TABLE sign_ins (
      state_hash text PRIMARY KEY,
      browser_hash text NOT NULL,
      mcp_server text REFERENCES mcp_servers (name) ON DELETE CASCADE,
      sealed bytea NOT NULL,
      is_from_shell boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL
    )
  `;
});
