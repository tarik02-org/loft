import type * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";

/** For how long somebody stays who was only seen, once. */
export const LASTS_UNKEPT = "90 days";

/**
 * The ID of a new contact, by who it is in a service (`service`, `place` and `person_id` of a table): so it is known
 * before the contact is there, and whoever takes somebody in at the same time takes in the same one.
 */
export const contactIdOf = (sql: SqlClient.SqlClient, table: string): Statement.Fragment =>
  sql`md5(jsonb_build_array(${sql(`${table}.service`)}, ${sql(`${table}.place`)}, ${sql(`${table}.person_id`)})::text)::uuid`;

/** What each contact is a part of, or it itself: `id` and `root`. For a query with `WITH RECURSIVE`. */
export const roots = (sql: SqlClient.SqlClient): Statement.Fragment => sql`
  roots AS (
    SELECT id, id AS root FROM plugin_contacts.contacts WHERE joined_into IS NULL
    UNION ALL
    SELECT c.id, r.root FROM plugin_contacts.contacts c JOIN roots r ON r.id = c.joined_into
  )
`;
