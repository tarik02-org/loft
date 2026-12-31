import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Threads, what waits for them, and what their agents are at. */
export const threads = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // `parent_id` is the thread whose agent started this one as a subagent, with the call that did: a call that runs
  // again finds the thread it made. `started_by` is whose agent began the project that this is the first thread of, by
  // the call `started_call_id`, and `is_awaited` whether it is told what comes of it. `unread`: its agent ended a run
  // that nobody has looked at. `closed_at` is when a person put it aside.
  // `settings` is what it says itself, as the narrowest place, until `settings_until`. `handover` and its options are
  // for the one time that a person says them. `side_used` is what models were asked beside the conversation.
  // `resume_at` is when the agent goes on by itself, once, as a person asked for it at a limit. `wakes_at` is when what
  // nobody has written may begin the next turn, as there was much lately, and `wakes_count` how much waits for that.
  // Nothing is told of one that `is_quiet`. `context` is how much of the model's window a person has chosen for it, in
  // tokens, and `cache` for how long its provider is to keep it, in minutes; none for what settings say.
  // `woken`: its agent works, and only because something woke it, so nobody hears of that before it has something to tell.
  // `cleaned_at` is when its output and its sessions were deleted, as nothing had happened for long.
  // `instead_of` is what it was given, while something else runs it: with why, and until when.
  yield* sql`
    CREATE TABLE threads (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      title text NOT NULL,
      model text NOT NULL,
      state text NOT NULL DEFAULT 'idle' CHECK (state IN ('idle', 'running', 'failed')),
      created_at timestamptz NOT NULL,
      parent_id uuid REFERENCES threads ON DELETE CASCADE,
      parent_call_id text,
      effort text,
      updated_at timestamptz NOT NULL,
      unread boolean NOT NULL DEFAULT false,
      last_position bigint NOT NULL DEFAULT 0,
      engine text,
      profile_id uuid REFERENCES profiles ON DELETE SET NULL,
      setup jsonb,
      instead_of jsonb,
      closed_at timestamptz,
      started_call_id text,
      started_by uuid REFERENCES threads ON DELETE SET NULL,
      is_awaited boolean NOT NULL DEFAULT false,
      handover text,
      handover_options jsonb,
      side_used jsonb NOT NULL DEFAULT '{}',
      resume_at timestamptz,
      wakes_at timestamptz,
      settings jsonb,
      settings_until timestamptz,
      wakes_count integer NOT NULL DEFAULT 0,
      is_quiet boolean NOT NULL DEFAULT false,
      context integer,
      cache integer,
      level text,
      woken boolean NOT NULL DEFAULT false,
      cleaned_at timestamptz,
      UNIQUE (parent_id, parent_call_id),
      UNIQUE (started_by, started_call_id),
      CHECK ((parent_id IS NULL) = (parent_call_id IS NULL))
    )
  `;
  yield* sql`CREATE INDEX threads_by_profile ON threads (profile_id)`;
  yield* sql`CREATE INDEX threads_by_project ON threads (project_id)`;
  yield* sql`CREATE INDEX threads_resume ON threads (resume_at) WHERE resume_at IS NOT NULL`;

  // What a thread was told. A row's ID makes delivering it twice harmless, and `key` is what may reach a thread once:
  // without a message it is one that none may come with any more. `position` is that of its item, once there is one.
  // `held`: a person stopped the agent before it had it, so it goes with the next one, and wakes nobody. `throttled`:
  // nobody has written it and nobody was asked for it, so it begins no turn by itself; `woke_at` is when it did, or was
  // let go to do so. `with_id` is the message with which this one is told, in one text.
  // `asked_by` is the thread whose agent waits for the answer to it, until it has got it. `script` is the call of a
  // script that takes an answer in place of its agent: of a message to another agent, whose answer the script gets, and
  // of that answer until it was taken. `ceiling` is whose word from outside stands behind it: `history/Mark.ts`.
  yield* sql`
    CREATE TABLE thread_inbox (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      seq bigint GENERATED ALWAYS AS IDENTITY,
      created_at timestamptz NOT NULL,
      delivered_at timestamptz,
      key text,
      message jsonb,
      position bigint,
      held boolean NOT NULL DEFAULT false,
      asked_by uuid REFERENCES threads ON DELETE SET NULL,
      script text,
      throttled boolean NOT NULL DEFAULT false,
      with_id uuid REFERENCES thread_inbox ON DELETE SET NULL,
      woke_at timestamptz,
      ceiling jsonb,
      UNIQUE (thread_id, key)
    )
  `;
  yield* sql`CREATE INDEX thread_inbox_pending ON thread_inbox (thread_id, seq) WHERE delivered_at IS NULL`;
  yield* sql`CREATE INDEX thread_inbox_asked_by ON thread_inbox (asked_by) WHERE asked_by IS NOT NULL`;
  yield* sql`CREATE INDEX thread_inbox_woke ON thread_inbox (thread_id, woke_at) WHERE woke_at IS NOT NULL`;
  yield* sql`CREATE INDEX thread_inbox_with ON thread_inbox (with_id) WHERE with_id IS NOT NULL`;

  // The one process that runs a thread. `epoch` grows with every holder, so a late write of an earlier one is refused.
  yield* sql`
    CREATE TABLE thread_leases (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      holder uuid NOT NULL,
      epoch bigint NOT NULL,
      expires_at timestamptz NOT NULL
    )
  `;

  // What a person wants of a thread that another server has: that one does it, and takes the row away.
  yield* sql`
    CREATE TABLE thread_orders (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      what jsonb NOT NULL,
      created_at timestamptz NOT NULL
    )
  `;
  yield* sql`CREATE INDEX thread_orders_thread ON thread_orders (thread_id)`;

  // What agents' calls ask of the person. A call that runs again after a restart finds its own by `key`.
  // `programs` are the names of the accesses that have a hand in what is asked.
  yield* sql`
    CREATE TABLE requests (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      call_id text NOT NULL,
      key text NOT NULL,
      ask jsonb NOT NULL,
      answer jsonb,
      created_at timestamptz NOT NULL,
      answered_at timestamptz,
      programs jsonb,
      UNIQUE (thread_id, call_id, key)
    )
  `;
  yield* sql`CREATE INDEX requests_open ON requests (created_at) WHERE answer IS NULL`;

  // What a person said where they were asked, for more than that once: `Thing` in the domain. It is for a thread, a
  // project or a zone, or for everywhere; with `turn` only until that is over, which is one of the thread.
  yield* sql`
    CREATE TABLE said_by_hand (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thing jsonb NOT NULL,
      word text NOT NULL CHECK (word IN ('allow', 'never')),
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      turn text,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      ends_at timestamptz,
      said_at timestamptz NOT NULL,
      CHECK (num_nonnulls(thread_id, project_id, zone_id) <= 1),
      CHECK (turn IS NULL OR thread_id IS NOT NULL)
    )
  `;

  // Calls that an agent went on without, as a message came while they ran. `n` is what the agent knows one by, and
  // `outcome` what it came to; without one it still runs. `ended_by` is the agent's own call that ended it, which then
  // told the agent of it. `needs_person`: it waits for what a person types. `is_muted`: the agent has
  // said that it is meant to be silent.
  yield* sql`
    CREATE TABLE left_calls (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      call_id text,
      n integer NOT NULL,
      tool text NOT NULL,
      input text NOT NULL,
      left_at timestamptz NOT NULL,
      outcome text,
      ended_by text,
      needs_person boolean NOT NULL DEFAULT false,
      is_muted boolean NOT NULL DEFAULT false,
      PRIMARY KEY (thread_id, call_id),
      UNIQUE (thread_id, n)
    )
  `;
  yield* sql`CREATE INDEX left_calls_running ON left_calls (thread_id) WHERE outcome IS NULL`;

  // Calls that print nothing for long, and whose agent was told so: when it was first, and how often. A call of a
  // script has its own ID here.
  yield* sql`
    CREATE TABLE silent_calls (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      call_id text,
      told_at timestamptz NOT NULL,
      times integer NOT NULL,
      PRIMARY KEY (thread_id, call_id)
    )
  `;

  // One that an agent runs, by the call that does. It goes once its result is an item. `start` is a `ScriptStart` as
  // JSON.
  yield* sql`
    CREATE TABLE scripts (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      call_id text,
      start text NOT NULL,
      PRIMARY KEY (thread_id, call_id)
    )
  `;

  // What it called, by number. `input` and `answer` are JSON. `place` is which answer it was that the script got;
  // without one it has got none yet.
  yield* sql`
    CREATE TABLE script_calls (
      thread_id uuid,
      call_id text,
      n integer,
      name text NOT NULL,
      input text NOT NULL,
      place integer,
      answered_at double precision,
      answer text,
      is_error boolean,
      PRIMARY KEY (thread_id, call_id, n),
      FOREIGN KEY (thread_id, call_id) REFERENCES scripts (thread_id, call_id) ON DELETE CASCADE
    )
  `;

  // The calls that ran a command in the project's own files. One that is asked for again was cut off.
  yield* sql`
    CREATE TABLE workspace_commands (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      call_id text,
      PRIMARY KEY (thread_id, call_id)
    )
  `;

  // Where commands of a thread's agent begin, as it was told last. Without a path, in the home folder.
  yield* sql`
    CREATE TABLE thread_begins (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      path text,
      is_of_project boolean NOT NULL,
      PRIMARY KEY (thread_id, environment_id)
    )
  `;

  // Folders that the agent of a thread was asked about, which is done once.
  yield* sql`
    CREATE TABLE folder_reminders (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      path text,
      PRIMARY KEY (thread_id, environment_id, path)
    )
  `;

  // What a thread has of its own beside what its project has, and what of that it does not have: as `project_equipment`.
  // Subagents have that of the thread they work for. Environments are by their names here too, as a thread attaches
  // none.
  yield* sql`
    CREATE TABLE thread_equipment (
      thread_id uuid REFERENCES threads ON DELETE CASCADE,
      ref text,
      is_here boolean NOT NULL,
      by text NOT NULL CHECK (by IN ('person', 'agent')),
      zones jsonb,
      PRIMARY KEY (thread_id, ref)
    )
  `;
  yield* sql`CREATE INDEX thread_equipment_by_ref ON thread_equipment (ref)`;
});
