import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Connections that are off, MCP servers, skills, and what threads hear of from outside. */
export const services = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // By the row in the settings, whatever it is of: an account of a plugin, a bot, an MCP server.
  yield* sql`
    CREATE TABLE turned_off (
      page text,
      row text,
      PRIMARY KEY (page, row)
    )
  `;

  // `title` is what people call it, and nothing while that is its name. `at` is how it is reached. `needed` is the sign-in that it asked for and did not get yet. `seen` is what it said of itself last, so that
  // threads need not wait for it: it is JSON, but not `jsonb`, which takes no NUL, and a server may write what it
  // likes. `made_as` is the ID of the request that made it: the same one may come twice, and finds it by that.
  yield* sql`
    CREATE TABLE mcp_servers (
      name text PRIMARY KEY,
      title text,
      at jsonb NOT NULL,
      sign_in jsonb NOT NULL,
      needed jsonb,
      seen text,
      made_as uuid,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;

  yield* sql`
    CREATE TABLE mcp_server_zones (
      name text REFERENCES mcp_servers (name) ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (name, zone_id)
    )
  `;

  // Those that the agent of a thread has connected for itself. `call_id` is the call that did so last.
  yield* sql`
    CREATE TABLE thread_mcp_servers (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      name text,
      at jsonb NOT NULL,
      credential text,
      call_id text NOT NULL,
      seen text,
      PRIMARY KEY (thread_id, name)
    )
  `;

  // What was said of servers that files in the folders of projects name, such as `.mcp.json`. `digest` is of what stood
  // there then. `server` is what was made of it, and nothing where a person does not want it.
  yield* sql`
    CREATE TABLE answered_mcp_servers (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      file text,
      entry text,
      digest text NOT NULL,
      server text,
      PRIMARY KEY (project_id, environment_id, file, entry)
    )
  `;

  // `sent`: a request is out and nobody knows how it ended, so after a restart it must not be made again. `sealed` is
  // what the server gave with its question, to go on with once that is answered. `output` is the beginning of what a
  // script's call got, to show it with the script.
  yield* sql`
    CREATE TABLE mcp_calls (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      call_id text,
      sent boolean NOT NULL DEFAULT false,
      round integer NOT NULL DEFAULT 0,
      sealed bytea,
      output text,
      PRIMARY KEY (thread_id, call_id)
    )
  `;

  // `current` and `newer` are what is known of the version in use, and of one that waits to be looked at. `made_as` is
  // the ID of the request that made it: the same one may come twice, and finds it by that.
  yield* sql`
    CREATE TABLE skills (
      name text PRIMARY KEY,
      source jsonb NOT NULL,
      current jsonb NOT NULL,
      newer jsonb,
      problem text,
      updated_at timestamptz NOT NULL,
      checked_at timestamptz,
      made_as uuid
    )
  `;

  // The files of both. All projects read the same rows.
  yield* sql`
    CREATE TABLE skill_files (
      skill text REFERENCES skills (name) ON DELETE CASCADE,
      is_newer boolean,
      path text,
      executable boolean NOT NULL,
      size integer NOT NULL,
      digest text NOT NULL,
      content bytea NOT NULL,
      PRIMARY KEY (skill, is_newer, path)
    )
  `;
  yield* sql`CREATE INDEX skill_files_digest ON skill_files (digest)`;

  // Skills of MCP servers that a person called in a project, as they were when the message was sent.
  yield* sql`
    CREATE TABLE called_skills (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      server text REFERENCES mcp_servers (name) ON DELETE CASCADE,
      name text,
      version jsonb NOT NULL,
      called_at timestamptz NOT NULL,
      PRIMARY KEY (project_id, server, name)
    )
  `;
  yield* sql`CREATE INDEX called_skills_by_server ON called_skills (server)`;

  yield* sql`
    CREATE TABLE called_skill_files (
      project_id uuid,
      server text,
      name text,
      path text,
      executable boolean NOT NULL,
      size integer NOT NULL,
      digest text NOT NULL,
      content bytea NOT NULL,
      PRIMARY KEY (project_id, server, name, path),
      FOREIGN KEY (project_id, server, name) REFERENCES called_skills (project_id, server, name) ON DELETE CASCADE
    )
  `;

  // What threads want to hear of from MCP servers. `call_id` is the agent's call that made it, none when a person did,
  // and `cursor` where to go on after a restart. For delivery by webhook, `hook_key` is in the address, and the secret
  // is sealed.
  yield* sql`
    CREATE TABLE subscriptions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      call_id text,
      server text NOT NULL,
      event text NOT NULL,
      arguments jsonb NOT NULL,
      note text NOT NULL,
      until_events integer,
      until_at timestamptz,
      state text NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'ended')),
      state_at timestamptz NOT NULL,
      end_reason text,
      end_detail text,
      events integer NOT NULL DEFAULT 0,
      last_event_at timestamptz,
      started_at timestamptz,
      cursor text,
      failure text,
      failing_since timestamptz,
      hook_key uuid NOT NULL DEFAULT gen_random_uuid() UNIQUE,
      hook_secret bytea,
      hook_id text,
      hook_until timestamptz,
      created_at timestamptz NOT NULL,
      ceiling jsonb,
      UNIQUE (thread_id, call_id),
      CHECK (state <> 'ended' OR end_reason IS NOT NULL)
    )
  `;
  yield* sql`CREATE INDEX subscriptions_open ON subscriptions (server) WHERE state <> 'ended'`;

  // What threads are to be told, whatever it is from. A row is written together with what must not forget it, and stays
  // after it was told, so that nothing is told twice. `same` is equal for one thing that comes in several ways.
  // `happening` is none where the thread has it as an item already. One that is `held` waits for a person.
  yield* sql`
    CREATE TABLE thread_wakes (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      key text,
      seq bigint GENERATED ALWAYS AS IDENTITY,
      subscription_id uuid REFERENCES subscriptions ON DELETE CASCADE,
      same text NOT NULL,
      happening text,
      held boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      told_at timestamptz,
      ceiling jsonb,
      PRIMARY KEY (thread_id, key)
    )
  `;
  yield* sql`CREATE INDEX thread_wakes_waiting ON thread_wakes (thread_id, seq) WHERE told_at IS NULL`;
  yield* sql`CREATE INDEX thread_wakes_same ON thread_wakes (thread_id, same)`;
});
