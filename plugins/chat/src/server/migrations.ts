import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * An agent says itself what goes where, so a thread is told once for all of its places.
 *
 * - `owners`: the account of the person who uses Loft, by its ID, and the chat that they have with the bot alone.
 * - `link_codes`: what is to be written there to prove it, and how often something else was.
 * - `workspaces`: the project and the thread that Loft has made for one.
 * - `ties`: a place outside and the thread that it goes to. `last_id` is the last message that was heard there. `name` is
 *   what the agent calls the place, `called` what people do, and `channel` its channel, which rules are about; each none
 *   for one from before there were any. `awaited` is the message that still waits for an answer, and `reached` the last
 *   one that has come to its agent. `owes` is there from the moment that a message has reached the agent until something
 *   of what it says goes there: `reminded` once it was told that nothing did, in the turn `owes_turn`. With `is_writing`
 *   there may be more of an answer there than `replies` say: a message can land as its server dies.
 *   One that `is_first` is where the thread may write without having been asked, for as long as the rules say so: the
 *   channel itself, which may be tied besides, and be so for several threads.
 *   `paid` is the last message from there that it has answered, or meant to leave without an answer.
 * - `openings`: places below what was written so, and the thread that it was. The first answer there makes a tie of one.
 * - `written`: what the bot has said there and stands by, so that it is not taken for the rest of an answer.
 * - `messages`: each that Loft has heard, once by its key. What it says is there only until its thread has it. `asker` is
 *   for whom the agent works because of it, and how far; none for the owner. `version` goes up as its writer changes one
 *   that no thread has yet. `again` is the tie of one that a thread had already, and that comes there with its new words.
 * - `asks`: what waits for the person, and the message that has the buttons for it.
 * - `talks`: a thread with places. All up to `cursor` is told, `turn` is what is known of the turn there, and one server
 *   at a time does it.
 * - `replies`: each that an agent wrote. One in `writing` is told anew by the next server. Of those `waiting` the service
 *   did not take the `text` yet, and those `gone` are to be taken back there.
 *   `mark_id` is the message that one is an answer to: for sure if `is_answer`, and else only if somebody else has written
 *   since. `quote` is words of it. `forwards` are the marks of messages
 *   that one passes on, and it says nothing itself then. The same goes for one with a `reaction`, which it puts on that of
 *   `mark_id`, or takes back there.
 *   `begins` is how it begins, as far as that is known. It `is_told` where another thread has the chat with the owner, and its
 *   agent knows that this was sent there.
 * - `reactions`: what people have put on what agents wrote, with the first words of that. `name` is none for the owner.
 * - `marks`: messages that agents were told of, by the short number that they have there. `heard_id` is that of the one in
 *   `messages`, for what somebody said to the agent. `author` is none for the owner. `words` are what one says by
 *   now, where its writer has changed it and the agent has not had that as a message.
 * - `silences`: messages that got no answer though the agent was reminded.
 * - `moves`: that an agent has handed a place on, by the `name` that it had for it, to another thread, by its call, with
 *   the message from there that the new one began with, and whether the person took that back. It `is_whole` but where
 *   only what one message of a channel is about was handed on, and the channel stayed.
 * - `bundles`: channels of which something is to be read at a time, from when on: its first message may be deleted by
 *   then. What was said is not here.
 * - `rules`: what a person has said, one for each that it is about.
 * - `known`: whom and what a rule can be about, by the names that the service has for them, as they wrote to the bot.
 *   `kind` is what somebody is there, by the word of the service; none for a place.
 * - `groups`: those that a bot is in, with the message by which the person was asked whom it listens to there.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_chat.owners (
      connection_id text PRIMARY KEY,
      user_id text NOT NULL,
      name text NOT NULL,
      direct text NOT NULL
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.link_codes (
      connection_id text PRIMARY KEY,
      code text NOT NULL,
      expires_at timestamptz NOT NULL,
      wrong integer NOT NULL DEFAULT 0
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.workspaces (
      connection_id text PRIMARY KEY,
      project_id uuid REFERENCES projects ON DELETE SET NULL,
      inbox_id uuid REFERENCES threads ON DELETE SET NULL
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.ties (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      connection_id text NOT NULL,
      place text NOT NULL,
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      last_id text NOT NULL,
      last_at timestamptz NOT NULL,
      awaited text,
      reached text,
      is_writing boolean NOT NULL DEFAULT false,
      channel text,
      name text,
      called text,
      owes text,
      owes_turn integer,
      is_first boolean NOT NULL DEFAULT false,
      paid text,
      UNIQUE (thread_id, name)
    )
  `;
  yield* sql`CREATE UNIQUE INDEX ties_place ON plugin_chat.ties (connection_id, place) WHERE NOT is_first`;
  yield* sql`
    CREATE UNIQUE INDEX ties_first ON plugin_chat.ties (thread_id, connection_id, place) WHERE is_first
  `;
  yield* sql`
    CREATE TABLE plugin_chat.openings (
      connection_id text NOT NULL,
      place text NOT NULL,
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      PRIMARY KEY (connection_id, place)
    )
  `;
  yield* sql`CREATE INDEX openings_by_thread ON plugin_chat.openings (thread_id)`;
  yield* sql`CREATE INDEX ties_by_thread ON plugin_chat.ties (thread_id)`;
  yield* sql`CREATE INDEX ties_awaited ON plugin_chat.ties (last_at) WHERE awaited IS NOT NULL OR is_writing`;
  yield* sql`
    CREATE TABLE plugin_chat.messages (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      connection_id text NOT NULL,
      key text NOT NULL,
      content jsonb,
      said_at timestamptz NOT NULL,
      tries integer NOT NULL DEFAULT 0,
      next_at timestamptz,
      asker jsonb,
      version integer NOT NULL DEFAULT 0,
      again uuid,
      UNIQUE (connection_id, key)
    )
  `;
  yield* sql`CREATE INDEX messages_waiting ON plugin_chat.messages (said_at) WHERE next_at IS NOT NULL`;
  yield* sql`
    CREATE TABLE plugin_chat.written (
      connection_id text NOT NULL,
      place text NOT NULL,
      message_id text NOT NULL,
      written_at timestamptz NOT NULL,
      PRIMARY KEY (connection_id, place, message_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.asks (
      request_id text PRIMARY KEY,
      connection_id text NOT NULL,
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      place text NOT NULL,
      message_id text,
      asked_at timestamptz NOT NULL,
      ended_at timestamptz
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.talks (
      thread_id uuid PRIMARY KEY REFERENCES threads ON DELETE CASCADE,
      cursor jsonb,
      turn jsonb,
      told_by uuid,
      told_until timestamptz
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.marks (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      -- A new place is stored after its first message was given to a thread.
      tie_id uuid NOT NULL REFERENCES plugin_chat.ties ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
      message_id text NOT NULL,
      author_id text NOT NULL,
      author text,
      heard_id uuid,
      made_at timestamptz NOT NULL,
      words text,
      changed_at timestamptz,
      UNIQUE (tie_id, message_id)
    )
  `;
  yield* sql`CREATE INDEX marks_heard ON plugin_chat.marks (heard_id) WHERE heard_id IS NOT NULL`;
  yield* sql`
    CREATE TABLE plugin_chat.replies (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      tie_id uuid REFERENCES plugin_chat.ties ON DELETE CASCADE,
      place text,
      position integer,
      nth integer NOT NULL,
      state text NOT NULL,
      reason text,
      text text,
      posted jsonb NOT NULL DEFAULT '[]',
      made_at timestamptz NOT NULL,
      mark_id bigint REFERENCES plugin_chat.marks ON DELETE SET NULL,
      is_answer boolean NOT NULL DEFAULT false,
      quote text,
      forwards jsonb,
      reaction jsonb,
      begins text NOT NULL DEFAULT '',
      is_told boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`CREATE INDEX replies_posted ON plugin_chat.replies USING gin (posted)`;
  yield* sql`
    CREATE TABLE plugin_chat.reactions (
      reply_id uuid NOT NULL REFERENCES plugin_chat.replies ON DELETE CASCADE,
      message_id text NOT NULL,
      user_id text NOT NULL,
      emoji text NOT NULL,
      name text,
      words text NOT NULL,
      made_at timestamptz NOT NULL,
      PRIMARY KEY (reply_id, message_id, user_id, emoji)
    )
  `;
  yield* sql`CREATE INDEX replies_by_mark ON plugin_chat.replies (mark_id) WHERE mark_id IS NOT NULL`;
  yield* sql`CREATE INDEX replies_by_thread ON plugin_chat.replies (thread_id, made_at)`;
  yield* sql`
    CREATE INDEX replies_pending ON plugin_chat.replies (thread_id) WHERE state IN ('writing', 'waiting', 'gone')
  `;
  yield* sql`
    CREATE TABLE plugin_chat.silences (
      thread_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      sent_as text NOT NULL,
      PRIMARY KEY (thread_id, sent_as)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.moves (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      key text NOT NULL UNIQUE,
      tie_id uuid NOT NULL REFERENCES plugin_chat.ties ON DELETE CASCADE,
      name text NOT NULL,
      message_id text NOT NULL,
      from_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      to_id uuid NOT NULL REFERENCES threads ON DELETE CASCADE,
      is_back boolean NOT NULL DEFAULT false,
      made_at timestamptz NOT NULL,
      is_whole boolean NOT NULL DEFAULT true
    )
  `;
  yield* sql`CREATE INDEX moves_by_tie ON plugin_chat.moves (tie_id, made_at)`;
  yield* sql`
    CREATE TABLE plugin_chat.bundles (
      connection_id text NOT NULL,
      place text NOT NULL,
      first_id text NOT NULL,
      first_at timestamptz NOT NULL,
      due_at timestamptz NOT NULL,
      tries integer NOT NULL DEFAULT 0,
      PRIMARY KEY (connection_id, place)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.rules (
      connection_id text NOT NULL,
      about jsonb NOT NULL,
      says jsonb NOT NULL,
      made_at timestamptz NOT NULL,
      PRIMARY KEY (connection_id, about)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.known (
      connection_id text NOT NULL,
      about jsonb NOT NULL,
      name text NOT NULL,
      seen_at timestamptz NOT NULL,
      kind text,
      PRIMARY KEY (connection_id, about)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_chat.groups (
      connection_id text NOT NULL,
      place text NOT NULL,
      name text NOT NULL,
      message_id text,
      asked_at timestamptz,
      PRIMARY KEY (connection_id, place)
    )
  `;
});

/**
 * - `reports`: what people have reported in a place, for the project that the rules name, and the thread there that has it:
 *   none for as long as it waits, as others were begun there within the hour. `state` is what the agent of the place knows
 *   of it, and `news` counts what it was told.
 * - `reported`: the messages of each, so that none goes there twice. Those of one call have the same `part`, and its
 *   `summary` until they are there.
 */
const Reports = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_chat.reports (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      tie_id uuid NOT NULL REFERENCES plugin_chat.ties ON DELETE CASCADE,
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      thread_id uuid UNIQUE REFERENCES threads ON DELETE CASCADE,
      title text NOT NULL,
      state text NOT NULL DEFAULT 'working',
      news integer NOT NULL DEFAULT 0,
      made_at timestamptz NOT NULL,
      next_at timestamptz,
      tries integer NOT NULL DEFAULT 0
    )
  `;
  yield* sql`CREATE INDEX reports_by_tie ON plugin_chat.reports (tie_id, made_at)`;
  yield* sql`CREATE INDEX reports_by_project ON plugin_chat.reports (project_id)`;
  yield* sql`CREATE INDEX reports_waiting ON plugin_chat.reports (next_at) WHERE next_at IS NOT NULL`;
  yield* sql`CREATE INDEX reports_open ON plugin_chat.reports (made_at) WHERE state <> 'over'`;
  yield* sql`
    CREATE TABLE plugin_chat.reported (
      connection_id text NOT NULL,
      channel text NOT NULL,
      message_id text NOT NULL,
      report_id uuid NOT NULL REFERENCES plugin_chat.reports ON DELETE CASCADE,
      place text NOT NULL,
      part integer NOT NULL,
      summary text,
      PRIMARY KEY (connection_id, channel, message_id)
    )
  `;
  yield* sql`CREATE INDEX reported_by_report ON plugin_chat.reported (report_id, part)`;
});

/**
 * `lines`: what Loft itself has written to the owner in their chat with the bot, so that the agent there knows what an
 * answer to one is about. With `turned_away` it is about
 * somebody who may have nothing done: who they are, and where and what they wrote. `told_to` is the thread that knows of
 * that, and `answered_at` when its agent has written back to them, which it does once.
 */
const Lines = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_chat.lines (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      connection_id text NOT NULL,
      message_id text NOT NULL,
      words text NOT NULL,
      made_at timestamptz NOT NULL,
      turned_away jsonb,
      told_to uuid REFERENCES threads ON DELETE SET NULL,
      answered_at timestamptz,
      UNIQUE (connection_id, message_id)
    )
  `;
  yield* sql`CREATE INDEX lines_by_thread ON plugin_chat.lines (told_to) WHERE told_to IS NOT NULL`;
  yield* sql`CREATE INDEX lines_by_age ON plugin_chat.lines (made_at)`;
});

/** `unread` of `ties`: the messages from there that have not come to its agent yet, which they do in any order. */
const Unread = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`ALTER TABLE plugin_chat.ties ADD COLUMN unread text[] NOT NULL DEFAULT '{}'`;
  yield* sql`
    UPDATE plugin_chat.ties SET unread = ARRAY[awaited] WHERE awaited IS NOT NULL AND awaited IS DISTINCT FROM reached
  `;
});

// Keep writing forwards for the previous server. Its inserts must fill the same rows as ours.
const Forwards = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_chat.reply_forwards (
      reply_id uuid REFERENCES plugin_chat.replies ON DELETE CASCADE,
      nth bigint,
      mark_id bigint NOT NULL REFERENCES plugin_chat.marks ON DELETE CASCADE,
      PRIMARY KEY (reply_id, nth)
    )
  `;
  yield* sql`CREATE INDEX forwards_by_mark ON plugin_chat.reply_forwards (mark_id)`;
  yield* sql`
    CREATE FUNCTION plugin_chat.keep_forwards() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      INSERT INTO plugin_chat.reply_forwards (reply_id, nth, mark_id)
      SELECT NEW.id, nth, id::bigint FROM jsonb_array_elements_text(NEW.forwards) WITH ORDINALITY AS f(id, nth);
      RETURN NEW;
    END $$
  `;
  yield* sql`
    CREATE TRIGGER keep_forwards AFTER INSERT ON plugin_chat.replies FOR EACH ROW
    WHEN (NEW.forwards IS NOT NULL) EXECUTE FUNCTION plugin_chat.keep_forwards()
  `;
  yield* sql`
    DO $$
    DECLARE missing text;
    BEGIN
      WITH forwarded AS (
        SELECT r.id AS reply_id, f.nth, f.id, m.id AS mark_id
        FROM plugin_chat.replies r CROSS JOIN jsonb_array_elements_text(r.forwards) WITH ORDINALITY AS f(id, nth)
          LEFT JOIN plugin_chat.marks m ON m.id = f.id::bigint
      ), kept AS (
        INSERT INTO plugin_chat.reply_forwards (reply_id, nth, mark_id)
        SELECT reply_id, nth, mark_id FROM forwarded WHERE mark_id IS NOT NULL
      )
      SELECT string_agg(DISTINCT id, ', ') INTO missing FROM forwarded WHERE mark_id IS NULL;
      IF missing IS NOT NULL THEN
        RAISE WARNING 'Forwarded chat marks already gone: %', missing;
      END IF;
    END $$
  `;
});

export const migrations = {
  "0001_Tables": Tables,
  "0002_Reports": Reports,
  "0003_Lines": Lines,
  "0004_Unread": Unread,
  "0005_Forwards": Forwards,
};

export const topics = {
  connections: { owners: [], rules: [], known: [], groups: ["message_id", "asked_at"] },
  replies: {
    replies: ["text", "posted", "begins", "is_told"],
    silences: [],
    moves: ["key"],
    marks: ["heard_id", "made_at"],
  },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
