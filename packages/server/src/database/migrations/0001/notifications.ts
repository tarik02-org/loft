import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/**
 * What a person is told of threads while they are not in the app: `docs/internals/services.md`.
 *
 * - `push_keys`: the server's own pair, by which push services know it. `sealed` is the private one.
 * - `push_devices`: browsers to tell. `session_id` is who turned it on there, until that has run out. `origin` is where
 *   Loft was then, which push services want to know of whoever sends.
 * - `notices`: threads where something may be to tell, or to take back. It says only to look: what is true is looked up
 *   then. `waits_until`: not before that, as somebody is there who may see it by themselves, or was told of the thread
 *   just now. `is_seen`: somebody looked at the thread since.
 * - `told`: what was told of a thread last. `about` names what that was, so that nothing is told twice, and `is_over`
 *   that somebody has seen it, or that it does not hold any more. `is_many`: it was told together with others.
 * - `push_sends`: what a device is still to get, one for each `tag`. A server has it until `busy_until`.
 * - `notification_channels`: ways of plugins that are on, and what each tells.
 * - `channel_sends`: what one of them has told, or is still to tell, one for each `tag`. `mark` is what the plugin finds it
 *   by there, and stays until it was taken back. `next_at` is empty while there is nothing to do for as long as it holds.
 */
export const notifications = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE push_keys (
      one boolean PRIMARY KEY DEFAULT true CHECK (one),
      public text NOT NULL,
      sealed bytea NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE push_devices (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      session_id uuid REFERENCES sessions ON DELETE SET NULL,
      endpoint text NOT NULL UNIQUE,
      p256dh text NOT NULL,
      auth text NOT NULL,
      user_agent text NOT NULL,
      origin text NOT NULL,
      created_at timestamptz NOT NULL,
      told_at timestamptz
    )
  `;
  yield* sql`CREATE INDEX push_devices_by_session ON push_devices (session_id)`;

  // oxlint-disable-next-line loft/time-from-clock -- Triggers write `noted_at`, and have no other time.
  yield* sql`
    CREATE TABLE notices (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      noted_at timestamptz NOT NULL DEFAULT now(),
      waits_until timestamptz,
      is_seen boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`
    CREATE TABLE told (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      id uuid NOT NULL DEFAULT gen_random_uuid(),
      kind text NOT NULL,
      about text NOT NULL,
      title text NOT NULL,
      body text NOT NULL,
      path text NOT NULL,
      told_at timestamptz NOT NULL,
      is_over boolean NOT NULL DEFAULT false,
      is_many boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE INDEX told_lately ON told (told_at)`;
  yield* sql`
    CREATE TABLE push_sends (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      device_id uuid NOT NULL REFERENCES push_devices ON DELETE CASCADE,
      tag text NOT NULL,
      told_id uuid NOT NULL,
      is_quiet boolean NOT NULL DEFAULT false,
      tries integer NOT NULL DEFAULT 0,
      next_at timestamptz NOT NULL,
      busy_until timestamptz,
      UNIQUE (device_id, tag)
    )
  `;
  yield* sql`CREATE INDEX push_sends_next ON push_sends (next_at)`;

  yield* sql`
    CREATE TABLE notification_channels (
      id text PRIMARY KEY,
      tells text NOT NULL,
      told_at timestamptz
    )
  `;
  yield* sql`
    CREATE TABLE channel_sends (
      channel text NOT NULL REFERENCES notification_channels ON DELETE CASCADE,
      tag text NOT NULL,
      told_id uuid NOT NULL,
      is_quiet boolean NOT NULL DEFAULT false,
      mark text,
      tries integer NOT NULL DEFAULT 0,
      next_at timestamptz,
      busy_until timestamptz,
      PRIMARY KEY (channel, tag)
    )
  `;

  // The database notes it with what it is about, all or nothing. A thread that goes takes its requests along, and must
  // not be spoken of by then.
  // oxlint-disable-next-line loft/time-from-clock -- Triggers write `noted_at`, and have no other time.
  yield* sql`
    CREATE FUNCTION loft_note_thread() RETURNS trigger LANGUAGE plpgsql AS $$
    DECLARE
      thread uuid := CASE WHEN TG_TABLE_NAME = 'threads' THEN to_jsonb(NEW)->>'id'
        ELSE coalesce(to_jsonb(NEW), to_jsonb(OLD))->>'thread_id' END;
    BEGIN
      INSERT INTO notices (thread_id) SELECT id FROM threads WHERE id = thread
      ON CONFLICT (thread_id) DO UPDATE SET noted_at = now(), waits_until = NULL, is_seen = false;
      RETURN NULL;
    END
    $$
  `;
  // One that is to go on after a limit has not failed any more, and has again once it did not: `unread` is set then, and
  // not where the person takes that back.
  yield* sql`
    CREATE TRIGGER note_state AFTER UPDATE OF state, resume_at ON threads
    FOR EACH ROW WHEN (OLD.state IS DISTINCT FROM NEW.state OR (
      NEW.state = 'failed' AND OLD.resume_at IS DISTINCT FROM NEW.resume_at AND (NEW.resume_at IS NOT NULL OR NEW.unread)
    )) EXECUTE FUNCTION loft_note_thread()
  `;
  // A command that waits for what a person types asks for them too.
  yield* sql`
    CREATE TRIGGER note_typed AFTER UPDATE OF needs_person, outcome ON left_calls
    FOR EACH ROW WHEN (OLD.needs_person OR NEW.needs_person) EXECUTE FUNCTION loft_note_thread()
  `;
  yield* sql`
    CREATE TRIGGER note_asked AFTER INSERT OR DELETE ON requests FOR EACH ROW EXECUTE FUNCTION loft_note_thread()
  `;
  yield* sql`
    CREATE TRIGGER note_answered AFTER UPDATE OF answer ON requests
    FOR EACH ROW WHEN (OLD.answer IS DISTINCT FROM NEW.answer) EXECUTE FUNCTION loft_note_thread()
  `;

  // It may be known only after the end of a turn that the person is to hear of it.
  // oxlint-disable-next-line loft/time-from-clock -- Triggers write `noted_at`, and have no other time.
  yield* sql`
    CREATE FUNCTION loft_note_turn() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO notices (thread_id) SELECT thread_id FROM branches WHERE id = NEW.branch_id
      ON CONFLICT (thread_id) DO UPDATE SET noted_at = now(), waits_until = NULL, is_seen = false;
      RETURN NULL;
    END
    $$
  `;
  yield* sql`
    CREATE TRIGGER note_for_person AFTER UPDATE OF is_for_person ON turns
    FOR EACH ROW WHEN (NEW.is_for_person AND NOT OLD.is_for_person) EXECUTE FUNCTION loft_note_turn()
  `;
});
