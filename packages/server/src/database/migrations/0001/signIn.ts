import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** How the one person signs in, and what programs outside get in with. Everything secret is there as a hash. */
export const signIn = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // `hash` is a PHC string, which says how it was made. `developer_mode` is null until somebody has said it.
  yield* sql`
    CREATE TABLE owner_password (
      one boolean PRIMARY KEY DEFAULT true CHECK (one),
      hash text NOT NULL,
      developer_mode boolean
    )
  `;

  // `hash` is the SHA-256 of a random secret, which needs no slow hash. So it is of all tokens here. `device` is what an app
  // calls the one it is on: its secret comes in a header, and that of a browser in a cookie.
  yield* sql`
    CREATE TABLE sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      hash text NOT NULL UNIQUE,
      address text NOT NULL,
      user_agent text NOT NULL,
      device text,
      created_at timestamptz NOT NULL,
      seen_at timestamptz NOT NULL,
      expires_at timestamptz NOT NULL
    )
  `;

  // `credential` is its ID, as the authenticator made it, and `host` the relying party that it was made for.
  yield* sql`
    CREATE TABLE passkeys (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      credential text NOT NULL UNIQUE,
      name text NOT NULL,
      host text NOT NULL,
      public_key bytea NOT NULL,
      counter bigint NOT NULL,
      created_at timestamptz NOT NULL,
      used_at timestamptz
    )
  `;

  // Those without limits.
  yield* sql`
    CREATE TABLE api_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      hash text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL,
      used_at timestamptz,
      expires_at timestamptz
    )
  `;

  // Accesses with limits. They are apart from `api_tokens`, so that nothing lets one in that does not look at `limits`.
  // JSON's `null` would be read as none.
  yield* sql`
    CREATE TABLE limited_tokens (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      hash text NOT NULL UNIQUE,
      limits jsonb NOT NULL CHECK (jsonb_typeof(limits) = 'array'),
      created_at timestamptz NOT NULL,
      used_at timestamptz,
      expires_at timestamptz
    )
  `;

  // What a program gets by OAuth for the person's leave, and brings back once for its tokens. The access is a row of
  // `limited_tokens`.
  yield* sql`
    CREATE TABLE access_codes (
      hash text PRIMARY KEY,
      access_id uuid NOT NULL REFERENCES limited_tokens ON DELETE CASCADE,
      client text NOT NULL,
      redirect_uri text NOT NULL,
      challenge text NOT NULL,
      resource text NOT NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    )
  `;
  yield* sql`CREATE INDEX access_codes_by_access ON access_codes (access_id)`;

  // Those: a short one to ask with, and one to renew both with, which is good for once.
  yield* sql`
    CREATE TABLE access_tokens (
      hash text PRIMARY KEY,
      access_id uuid NOT NULL REFERENCES limited_tokens ON DELETE CASCADE,
      kind text NOT NULL CHECK (kind IN ('access', 'refresh')),
      client text NOT NULL,
      resource text NOT NULL,
      expires_at timestamptz NOT NULL,
      used_at timestamptz
    )
  `;
  yield* sql`CREATE INDEX access_tokens_by_access ON access_tokens (access_id)`;
});
