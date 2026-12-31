import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What holds everywhere or in a zone: settings, looks, plugins, and where large things are stored. */
export const places = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const time = sql`to_timestamp(${yield* Clock.currentTimeMillis}::float8 / 1000)`;

  // A project is in one zone, and what it gets has to be in that zone too. The usual one is that of a new project where
  // nothing says another one.
  yield* sql`
    CREATE TABLE zones (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL UNIQUE,
      created_at timestamptz NOT NULL,
      settings jsonb NOT NULL DEFAULT '{}',
      is_usual boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE UNIQUE INDEX zones_usual ON zones (is_usual) WHERE is_usual`;
  yield* sql`INSERT INTO zones (name, is_usual, created_at) VALUES ('Personal', true, ${time})`;

  // What agents may do, in lines: `Line` in the domain. A level is one that is chosen for a thread. What names one that
  // was removed has the one in `replaced_by` from then on.
  yield* sql`
    CREATE TABLE policies (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      lines jsonb NOT NULL,
      is_level boolean NOT NULL,
      replaced_by text
    )
  `;
  yield* sql`CREATE UNIQUE INDEX policies_named ON policies (is_level, name) WHERE replaced_by IS NULL`;

  // What is said of tools where they are set up, by the name of their set: `ToolWords` in the domain. A set of a plugin
  // that is off keeps it.
  yield* sql`
    CREATE TABLE tool_words (
      name text PRIMARY KEY,
      words jsonb NOT NULL
    )
  `;

  yield* sql`
    CREATE TABLE global_settings (
      one boolean PRIMARY KEY DEFAULT true CHECK (one),
      settings jsonb NOT NULL
    )
  `;
  yield* sql`INSERT INTO global_settings (settings) VALUES ('{}')`;

  // Those that a person made: `look` has all values, by `Look` in the domain. Those that everybody has are in the code.
  yield* sql`
    CREATE TABLE themes (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      base text NOT NULL,
      look jsonb NOT NULL,
      created_at timestamptz NOT NULL
    )
  `;

  // `revision` counts each change here or in `themes`, and whoever changes something changes it first, so that one
  // waits for the other. `light` and `dark` are the ID of a theme, or the name of a built-in one.
  yield* sql`
    CREATE TABLE appearance (
      one boolean PRIMARY KEY DEFAULT true CHECK (one),
      revision integer NOT NULL DEFAULT 0,
      mode text NOT NULL DEFAULT 'system',
      light text NOT NULL DEFAULT 'loft',
      dark text NOT NULL DEFAULT 'loft',
      motion text NOT NULL DEFAULT 'system',
      close_buttons text NOT NULL DEFAULT 'system',
      close_on_icon boolean NOT NULL DEFAULT false,
      tool_calls text NOT NULL DEFAULT 'folded',
      thinking text NOT NULL DEFAULT 'shown',
      answers text NOT NULL DEFAULT 'written',
      work_line text NOT NULL DEFAULT 'above',
      questions text NOT NULL DEFAULT 'tabs'
    )
  `;
  yield* sql`INSERT INTO appearance DEFAULT VALUES`;

  // Some plugins are off until a person turns them on, so this has what a person chose. Each plugin has tables of its
  // own, in a schema of its own.
  yield* sql`
    CREATE TABLE plugins_turned (
      id text PRIMARY KEY,
      is_on boolean NOT NULL
    )
  `;

  // A mark of the key that all is sealed with, by which another one is known.
  yield* sql`
    CREATE TABLE server_key (
      is_only boolean PRIMARY KEY DEFAULT true CHECK (is_only),
      fingerprint text NOT NULL
    )
  `;

  // What all servers answer TLS with where no proxy does: the last one, by `number`. `sealed` is the key. The one
  // before has signed the certificate, and `signer`, which is shown once this key has signed for the next one.
  yield* sql`
    CREATE TABLE own_tls (
      number integer PRIMARY KEY,
      certificate text NOT NULL,
      signer text,
      sealed bytea NOT NULL,
      made_at timestamptz NOT NULL
    )
  `;

  // Where large things are stored: in the data folder, which is always there, or in a `place` that a plugin opens. New
  // ones go to the one that `takes_new`. All that is in one goes to `moves_to`, by the server that is its `holder`, unless it has a
  // `move_problem`; `move_size` is how much there was, and `unmoved` what could not be moved. `stirred_at` is written as
  // that goes on, for those who watch. A server that begins with it sets another `move_run`: with that alone may
  // anything be written to the other one.
  yield* sql`
    CREATE TABLE storages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      name text NOT NULL,
      place jsonb NOT NULL,
      takes_new boolean NOT NULL DEFAULT false,
      moves_to uuid REFERENCES storages CHECK (moves_to <> id),
      move_size bigint NOT NULL DEFAULT 0,
      move_problem text,
      unmoved jsonb NOT NULL DEFAULT '[]',
      stirred_at timestamptz,
      move_run uuid,
      holder uuid,
      held_until timestamptz,
      created_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE UNIQUE INDEX storages_new ON storages (takes_new) WHERE takes_new`;
  yield* sql`INSERT INTO storages (name, place, takes_new, created_at) VALUES ('Loft''s server', '{"_tag": "Folder"}', true, ${time})`;

  // The bytes of attachments, as blobs. `storage_id` is where they are, and `key` what they are encrypted with, sealed. In
  // `also_in` there may be some of them too, on their way there or from there, which are to go. `fingerprint` is of what
  // is in it: equal files are stored once in a storage. It has none while it is written, and again once it is to go.
  // `size` counts what may be there, also of one that is not whole.
  yield* sql`
    CREATE TABLE stored_files (
      id uuid PRIMARY KEY,
      storage_id uuid NOT NULL REFERENCES storages,
      also_in uuid REFERENCES storages CHECK (also_in <> storage_id),
      key bytea NOT NULL,
      fingerprint text,
      size bigint NOT NULL DEFAULT 0,
      used_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE UNIQUE INDEX stored_files_equal ON stored_files (fingerprint, storage_id)`;
  yield* sql`CREATE INDEX stored_files_storage ON stored_files (storage_id)`;
  yield* sql`CREATE INDEX stored_files_also ON stored_files (also_in) WHERE also_in IS NOT NULL`;

  // Files on their way here, each with the ID of the attachment that it will be. All before `at` is there for good:
  // whole parts among the blobs, with their hashes in `hashes`, and in `rest` what is less than one, sealed.
  yield* sql`
    CREATE TABLE uploads (
      id uuid PRIMARY KEY,
      name text NOT NULL,
      size bigint NOT NULL,
      file_id uuid NOT NULL REFERENCES stored_files,
      at bigint NOT NULL DEFAULT 0,
      hashes bytea NOT NULL DEFAULT '',
      rest bytea,
      used_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE INDEX uploads_file ON uploads (file_id)`;

  // Bytes by their SHA-256, for texts of conversations: equal ones are there once.
  yield* sql`
    CREATE TABLE contents (
      hash bytea PRIMARY KEY,
      size integer NOT NULL,
      bytes bytea NOT NULL,
      written_at timestamptz NOT NULL
    )
  `;
});
