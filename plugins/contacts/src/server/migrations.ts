import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `contacts`: people and bots. `name` is what the person calls them, and `is_bot` what the person says of that. One
 *   that has become a part of another is still there, so that links to it lead to that, and it can be itself again.
 *   `is_kept` are those that the person has chosen or changed: they do not go by themselves.
 * - `handles`: who they are in services, by what stays. A service that lets nobody keep names has none here.
 *   `address_mark` is the same for the same address that services have confirmed, and nothing to tell it by. When it was
 *   asked for says `address_asked_at`: each is asked for once.
 * - `handle_zones`: where a handle was met or chosen, also once the thread is gone in which that was. A zone that is gone
 *   may still stand here, and means nothing.
 * - `joins`: what was made one, with the name and the note before and after, so that it can be undone. `joined_by` is who
 *   said it.
 * - `appeared`: who came up in which item, as a handle or, where the person spoke of them, as a contact.
 * - `proposals`: what agents think of people, and what the person has said to it. What was refused stays, so that it is not
 *   proposed again.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_contacts.contacts (
      id uuid PRIMARY KEY,
      name text,
      note text NOT NULL DEFAULT '',
      is_me boolean NOT NULL DEFAULT false,
      is_bot boolean,
      is_kept boolean NOT NULL DEFAULT false,
      joined_into uuid REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      created_at timestamptz NOT NULL,
      CHECK (joined_into <> id)
    )
  `;
  yield* sql`CREATE UNIQUE INDEX contacts_me ON plugin_contacts.contacts (is_me) WHERE is_me`;
  yield* sql`CREATE INDEX contacts_joined ON plugin_contacts.contacts (joined_into) WHERE joined_into IS NOT NULL`;
  yield* sql`
    CREATE TABLE plugin_contacts.handles (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      contact_id uuid NOT NULL REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      service text NOT NULL,
      place text NOT NULL,
      person_id text NOT NULL,
      handle text,
      name text,
      place_name text,
      is_bot boolean,
      seen_at timestamptz NOT NULL,
      address_mark text,
      address_asked_at timestamptz,
      UNIQUE (service, place, person_id)
    )
  `;
  yield* sql`CREATE INDEX handles_contact ON plugin_contacts.handles (contact_id)`;
  yield* sql`
    CREATE TABLE plugin_contacts.handle_zones (
      handle_id uuid REFERENCES plugin_contacts.handles ON DELETE CASCADE,
      zone_id uuid,
      PRIMARY KEY (handle_id, zone_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_contacts.joins (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      contact_id uuid NOT NULL REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      joined_id uuid NOT NULL REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      handle_ids uuid[] NOT NULL,
      name_before text,
      name_after text,
      note_before text NOT NULL,
      note_after text NOT NULL,
      made_at timestamptz NOT NULL,
      undone_at timestamptz,
      joined_by text NOT NULL DEFAULT 'person'
    )
  `;
  yield* sql`
    CREATE TABLE plugin_contacts.appeared (
      branch_id uuid NOT NULL,
      position bigint NOT NULL,
      handle_id uuid REFERENCES plugin_contacts.handles ON DELETE CASCADE,
      contact_id uuid REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      how text NOT NULL,
      said_at timestamptz NOT NULL,
      CHECK ((handle_id IS NULL) <> (contact_id IS NULL))
    )
  `;
  yield* sql`CREATE INDEX appeared_place ON plugin_contacts.appeared (branch_id, position)`;
  yield* sql`CREATE INDEX appeared_handle ON plugin_contacts.appeared (handle_id)`;
  yield* sql`CREATE INDEX appeared_contact ON plugin_contacts.appeared (contact_id)`;
  yield* sql`
    CREATE TABLE plugin_contacts.proposals (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      contact_id uuid NOT NULL REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      other_id uuid REFERENCES plugin_contacts.contacts ON DELETE CASCADE,
      note text,
      reason text NOT NULL,
      thread_id uuid REFERENCES threads ON DELETE SET NULL,
      is_from_outside boolean NOT NULL,
      state text NOT NULL DEFAULT 'open' CHECK (state IN ('open', 'agreed', 'refused')),
      made_at timestamptz NOT NULL,
      CHECK ((other_id IS NULL) <> (note IS NULL))
    )
  `;
  yield* sql`CREATE INDEX proposals_contact ON plugin_contacts.proposals (contact_id)`;
  yield* sql`CREATE INDEX proposals_other ON plugin_contacts.proposals (other_id)`;
});

export const migrations = { "0001_Tables": Tables };

/** What the app sees of the tables, and the columns that only the server looks at. */
export const topics = {
  people: {
    contacts: ["created_at"],
    handles: ["seen_at", "address_mark", "address_asked_at"],
    handle_zones: [],
    joins: [],
    appeared: [],
  },
  proposals: { proposals: [] },
} satisfies Record<keyof typeof TOPICS, Topics[string]>;
