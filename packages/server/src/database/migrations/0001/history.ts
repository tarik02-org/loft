import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What was said and done: `docs/internals/history.md`. */
export const history = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // One line of a thread. Of a thread that is gone, one stays for as long as others show a part of it. `shown_at` is
  // when it became the current one, so that who goes back to a version finds it as they left it.
  yield* sql`
    CREATE TABLE branches (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      is_current boolean NOT NULL,
      parent_id uuid REFERENCES branches,
      forked_at bigint,
      created_at timestamptz NOT NULL,
      shown_at timestamptz NOT NULL,
      CHECK ((parent_id IS NULL) = (forked_at IS NULL))
    )
  `;
  yield* sql`CREATE UNIQUE INDEX branches_current ON branches (thread_id) WHERE is_current`;
  yield* sql`CREATE INDEX branches_by_thread ON branches (thread_id)`;
  yield* sql`CREATE INDEX branches_by_parent ON branches (parent_id)`;

  // What an engine knows of a branch. Of a thread that is gone, one stays until its engine has forgotten it too; one
  // that belongs to no thread was only opened to ask a model something, and is in use until `kept_until`. `seen` is up
  // to which position it knows the history, and `told` up to where it was told what plugins put there. It knows by
  // itself what was said after `began`; `missed` are pairs of positions, the first and the last, of what it was only
  // told, and `owes` is whether it still has to be told the last of that. Until `cached_until` the provider keeps what
  // it was asked last, as the engine says.
  yield* sql`
    CREATE TABLE engine_sessions (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      seq bigint GENERATED ALWAYS AS IDENTITY,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      branch_id uuid REFERENCES branches ON DELETE SET NULL,
      engine text NOT NULL,
      harness text,
      native text,
      seen bigint NOT NULL,
      is_lost boolean NOT NULL DEFAULT false,
      model text,
      effort text,
      created_at timestamptz NOT NULL,
      setup jsonb,
      told bigint NOT NULL DEFAULT 0,
      began bigint NOT NULL DEFAULT 0,
      missed jsonb NOT NULL DEFAULT '[]',
      owes boolean NOT NULL DEFAULT false,
      kept_until timestamptz,
      cached_until timestamptz
    )
  `;
  yield* sql`CREATE INDEX engine_sessions_by_branch ON engine_sessions (branch_id, seq)`;
  yield* sql`CREATE INDEX engine_sessions_by_thread ON engine_sessions (thread_id)`;

  // `session_id` and `native_id` are who told it, and its name there.
  yield* sql`
    CREATE TABLE items (
      branch_id uuid REFERENCES branches ON DELETE CASCADE,
      position bigint,
      kind text NOT NULL,
      head jsonb NOT NULL,
      session_id uuid REFERENCES engine_sessions ON DELETE SET NULL,
      native_id text,
      created_at timestamptz NOT NULL,
      PRIMARY KEY (branch_id, position),
      UNIQUE (session_id, native_id)
    )
  `;

  yield* sql`
    CREATE TABLE item_parts (
      branch_id uuid,
      position bigint,
      path text,
      media_type text NOT NULL,
      hash bytea NOT NULL REFERENCES contents (hash),
      PRIMARY KEY (branch_id, position, path),
      FOREIGN KEY (branch_id, position) REFERENCES items (branch_id, position) ON DELETE CASCADE
    )
  `;
  yield* sql`CREATE INDEX item_parts_by_hash ON item_parts (hash)`;

  // `ceiling` is whose word from outside stands behind it, and `leaves` what the next one begins with. `is_for_person`: the
  // person is told of its end, whoever began it.
  yield* sql`
    CREATE TABLE turns (
      branch_id uuid REFERENCES branches ON DELETE CASCADE,
      ordinal integer,
      first_position bigint NOT NULL,
      session_id uuid REFERENCES engine_sessions ON DELETE SET NULL,
      state text NOT NULL CHECK (state IN ('running', 'done', 'failed', 'stopped')),
      usage jsonb NOT NULL DEFAULT '{}',
      context integer,
      started_at timestamptz NOT NULL,
      ended_at timestamptz,
      ceiling jsonb,
      leaves jsonb,
      is_for_person boolean NOT NULL DEFAULT false,
      PRIMARY KEY (branch_id, ordinal),
      UNIQUE (branch_id, first_position)
    )
  `;
  yield* sql`CREATE INDEX turns_by_session ON turns (session_id)`;

  yield* sql`
    CREATE TABLE fork_points (
      branch_id uuid,
      position bigint,
      session_id uuid NOT NULL REFERENCES engine_sessions ON DELETE CASCADE,
      at text NOT NULL,
      PRIMARY KEY (branch_id, position),
      FOREIGN KEY (branch_id, position) REFERENCES items (branch_id, position) ON DELETE CASCADE
    )
  `;
  yield* sql`CREATE INDEX fork_points_by_session ON fork_points (session_id)`;

  // What a session was told beside the conversation, as it was told last: `docs/internals/context.md`. One without a
  // text was left out. `position` is the last one of the thread when it was told, and `details` is for the app's half
  // of the way that made it.
  yield* sql`
    CREATE TABLE session_parts (
      session_id uuid REFERENCES engine_sessions ON DELETE CASCADE,
      place text,
      id text,
      ordinal integer NOT NULL,
      source jsonb NOT NULL,
      title text NOT NULL,
      hash bytea REFERENCES contents (hash),
      is_deferred boolean NOT NULL,
      problem text,
      position bigint NOT NULL,
      told_at timestamptz NOT NULL,
      details jsonb,
      PRIMARY KEY (session_id, place, id)
    )
  `;
  yield* sql`CREATE INDEX session_parts_by_hash ON session_parts (hash)`;

  // Texts of plugins that stand for a conversation up to a position. They are kept beside it, and used if somebody
  // wants to.
  yield* sql`
    CREATE TABLE prepared (
      branch_id uuid REFERENCES branches ON DELETE CASCADE,
      position bigint,
      hash bytea NOT NULL REFERENCES contents (hash),
      plugin text,
      PRIMARY KEY (branch_id, plugin, position)
    )
  `;
  yield* sql`CREATE INDEX prepared_by_hash ON prepared (hash)`;

  // What plugins derive from items, with the version that filled their tables.
  yield* sql`
    CREATE TABLE projections (
      plugin text,
      name text,
      version integer NOT NULL,
      kinds text[] NOT NULL,
      PRIMARY KEY (plugin, name)
    )
  `;

  // How far one is, by branch: positions of a thread are given under a lock, so within a branch none comes late.
  yield* sql`
    CREATE TABLE projection_cursors (
      plugin text,
      name text,
      branch_id uuid REFERENCES branches ON DELETE CASCADE,
      position bigint NOT NULL,
      PRIMARY KEY (branch_id, plugin, name),
      FOREIGN KEY (plugin, name) REFERENCES projections (plugin, name) ON DELETE CASCADE
    )
  `;

  // Items that a projection knew and that were deleted, until it has heard of them.
  yield* sql`
    CREATE TABLE projection_gone (
      plugin text,
      name text,
      branch_id uuid,
      position bigint,
      PRIMARY KEY (plugin, name, branch_id, position),
      FOREIGN KEY (plugin, name) REFERENCES projections (plugin, name) ON DELETE CASCADE
    )
  `;

  // What can be found of items, folded by `foldText`. `part` is 0 for the text of an item, and the number of a call in
  // it. `grams` are the hashes of `grams.ts`, which narrow down where to look.
  yield* sql`
    CREATE TABLE search_texts (
      branch_id uuid,
      position bigint,
      part integer,
      who text NOT NULL CHECK (
        who IN ('person', 'agent', 'otherAgent', 'automation', 'outside', 'tool', 'plugin')
      ),
      said_at timestamptz NOT NULL,
      text text NOT NULL,
      grams integer[] STORAGE EXTERNAL NOT NULL,
      PRIMARY KEY (branch_id, position, part),
      FOREIGN KEY (branch_id, position) REFERENCES items (branch_id, position) ON DELETE CASCADE
    )
  `;
  // Otherwise entries are gathered, and now and then one unlucky write sorts in all of them.
  yield* sql`CREATE INDEX search_texts_grams ON search_texts USING gin (grams) WITH (fastupdate = off)`;
});
