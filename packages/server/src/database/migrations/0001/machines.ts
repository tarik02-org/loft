import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** What Loft made to run commands in, and the terminals everywhere. */
export const machines = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // Those that Loft made, each an environment. `ref` is the provider's name for it, unknown until it was made, and
  // `spec` what its template said then. `made_by` and `call_id` are the thread and the call that asked for it. `worker`
  // is the process that is changing it, until `worker_until`. `archive` says what is stored of it, and has its key,
  // sealed. `away_since`: what made it is not there, as its plugin is off, and that time does not count for it. The row
  // stays when the machine is deleted.
  // `leaving` is what was begun that takes it away from who works there. It is set before its provider hears of it and
  // stays until the end is known, also when the server stops in between. `stopping`: it is put to sleep, or packed for
  // its archive, and has to be started before anybody works there. `destroying`: its archive is all that counts, and
  // what is left of it is only to be removed.
  yield* sql`
    CREATE TABLE machines (
      environment_id uuid PRIMARY KEY REFERENCES environments,
      spec jsonb NOT NULL,
      ref text,
      project_id uuid REFERENCES projects ON DELETE SET NULL,
      made_by uuid REFERENCES threads ON DELETE SET NULL,
      call_id text,
      kept boolean NOT NULL,
      state text NOT NULL DEFAULT 'requested' CHECK (state IN ('requested', 'hot', 'cold', 'archived', 'lost', 'deleted')),
      wanted text NOT NULL DEFAULT 'hot' CHECK (wanted IN ('hot', 'cold', 'archived', 'deleted')),
      keeps_programs boolean NOT NULL DEFAULT false,
      since timestamptz NOT NULL,
      last_active_at timestamptz NOT NULL,
      held_until timestamptz,
      problem text,
      attempts integer NOT NULL DEFAULT 0,
      try_at timestamptz,
      archive jsonb,
      worker uuid,
      worker_until timestamptz,
      created_at timestamptz NOT NULL,
      away_since timestamptz,
      leaving text CHECK (leaving IN ('stopping', 'destroying')),
      archive_in uuid GENERATED ALWAYS AS ((archive->>'storage')::uuid) STORED REFERENCES storages,
      archive_also_in uuid GENERATED ALWAYS AS ((archive->>'alsoIn')::uuid) STORED REFERENCES storages,
      UNIQUE (made_by, call_id)
    )
  `;
  yield* sql`CREATE INDEX machines_alive ON machines (state) WHERE state <> 'deleted'`;
  // So no storage goes that an archive is in, and none comes to be in one that is gone.
  yield* sql`CREATE INDEX machines_archived ON machines (archive_in) WHERE archive_in IS NOT NULL`;

  // `kept_id` is the machine's name for it, unknown until it started. A call has one terminal, so a call that runs
  // again after a restart finds the program it started before. `sealed` is what a command was given, so that its output
  // is masked and its SSH keys are offered also after a restart. It is forgotten when the command ends. In a log nothing
  // runs: Loft writes there itself, such as what a program says beside its answers. One
  // of a plugin is on Loft's own server: it has no environment and no project.
  yield* sql`
    CREATE TABLE terminals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      call_id text,
      title text NOT NULL,
      command text,
      cwd text,
      kept_id text,
      state text NOT NULL DEFAULT 'running' CHECK (state IN ('running', 'exited', 'lost')),
      exit_code integer,
      started_at timestamptz NOT NULL,
      sealed bytea,
      is_log boolean NOT NULL DEFAULT false,
      UNIQUE (thread_id, call_id)
    )
  `;
  yield* sql`CREATE INDEX terminals_project ON terminals (project_id)`;
  // Each server looks every few seconds which of them nobody follows.
  yield* sql`CREATE INDEX terminals_running ON terminals (id) WHERE state = 'running'`;

  // The server that keeps what a terminal prints. Not in `terminals`: pages are told of each change there.
  yield* sql`
    CREATE TABLE terminal_followers (
      terminal_id uuid PRIMARY KEY REFERENCES terminals ON DELETE CASCADE,
      server text NOT NULL,
      until timestamptz NOT NULL
    )
  `;

  // What it printed, by the offset of a chunk's first byte.
  yield* sql`
    CREATE TABLE terminal_output (
      terminal_id uuid REFERENCES terminals ON DELETE CASCADE,
      start bigint,
      data bytea NOT NULL,
      printed_at timestamptz,
      PRIMARY KEY (terminal_id, start)
    )
  `;

  // Computers of people that were allowed, by their public keys. A row outlives its environment, so that a computer that
  // was away when somebody removed it is told so.
  yield* sql`
    CREATE TABLE computers (
      key text PRIMARY KEY,
      environment_id uuid UNIQUE REFERENCES environments ON DELETE SET NULL,
      system text NOT NULL,
      arch text NOT NULL,
      paused text,
      trouble text,
      rules jsonb,
      tickets jsonb NOT NULL DEFAULT '[]',
      version text,
      updates boolean,
      update_asked_at timestamptz,
      update_problem text,
      seen_at timestamptz NOT NULL,
      left_at timestamptz
    )
  `;
  // The threads that something was dropped into from a computer. A row outlives its thread, so that the computer is told
  // that nobody needs it any more.
  yield* sql`
    CREATE TABLE ticket_uses (
      environment_id uuid NOT NULL REFERENCES environments ON DELETE CASCADE,
      path text NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      UNIQUE (environment_id, path, thread_id)
    )
  `;
});
