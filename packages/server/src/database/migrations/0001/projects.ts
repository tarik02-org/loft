import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

/** Projects, and what each has for itself. */
export const projects = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  // `parent_id` is what it is inside of: nothing is deleted while something is left inside. It is called as its first
  // thread until `is_named`. `settled` is done with, until somebody writes there, and empty while its age decides.
  // `touched_at` is when a person last wrote there: agents do not move it, so lists stay in order as they work. `pin`
  // is its place among the pinned ones, which people arrange. `deleted_at` is set while it can still be restored: nobody is
  // shown it, or anything of it. What was deleted together has the same time.
  yield* sql`
    CREATE TABLE projects (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      zone_id uuid NOT NULL REFERENCES zones,
      created_at timestamptz NOT NULL,
      layout jsonb,
      settled boolean,
      touched_at timestamptz NOT NULL,
      pin integer,
      snoozed_until timestamptz,
      parent_id uuid REFERENCES projects,
      name text NOT NULL DEFAULT 'New project',
      is_named boolean NOT NULL DEFAULT false,
      settings jsonb NOT NULL DEFAULT '{}',
      deleted_at timestamptz,
      CHECK (parent_id <> id)
    )
  `;
  yield* sql`CREATE INDEX projects_by_parent ON projects (parent_id)`;
  yield* sql`CREATE INDEX projects_deleted ON projects (id) WHERE deleted_at IS NOT NULL`;

  // Where policies hold: with neither, everywhere.
  yield* sql`
    CREATE TABLE policy_places (
      policy_id uuid NOT NULL REFERENCES policies ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      CHECK (zone_id IS NULL OR project_id IS NULL),
      UNIQUE NULLS NOT DISTINCT (policy_id, zone_id, project_id)
    )
  `;

  yield* sql`
    CREATE TABLE project_environments (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      PRIMARY KEY (project_id, environment_id)
    )
  `;

  // What was brought in by hand, or sent away: `docs/internals/equipment.md`. `zones` are those that it was in then, as
  // `Zones` has them, and nothing for an environment: they keep a project out of other ones. That an environment is there is said by
  // `project_environments`.
  yield* sql`
    CREATE TABLE project_equipment (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      ref text,
      is_here boolean NOT NULL,
      by text NOT NULL CHECK (by IN ('person', 'agent')),
      zones jsonb,
      PRIMARY KEY (project_id, ref)
    )
  `;
  yield* sql`CREATE INDEX project_equipment_by_ref ON project_equipment (ref)`;

  // What nobody offers to keep for a project any more.
  yield* sql`
    CREATE TABLE equipment_declined (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      ref text,
      PRIMARY KEY (project_id, ref)
    )
  `;

  // Folders of environments that a project works in, as somebody has said. One that is `hidden` was taken away by a
  // person, and no agent adds it again. An agent may take away only what an agent has added (`by_agent`). `is_main` is
  // on one at most in an environment, and on none where nobody has said so.
  yield* sql`
    CREATE TABLE project_folders (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      environment_id uuid NOT NULL REFERENCES environments ON DELETE CASCADE,
      path text NOT NULL,
      remote text,
      hidden boolean NOT NULL DEFAULT false,
      created_at timestamptz NOT NULL,
      is_repository boolean NOT NULL,
      is_main boolean NOT NULL DEFAULT false,
      by_agent boolean NOT NULL,
      UNIQUE (project_id, environment_id, path)
    )
  `;
  yield* sql`CREATE UNIQUE INDEX project_folders_main ON project_folders (project_id, environment_id) WHERE is_main`;

  // Checkouts where agents of a project have looked or worked, by themselves. Nobody is shown them: pull requests are
  // found by them, and what is remembered of a repository.
  yield* sql`
    CREATE TABLE seen_checkouts (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      path text,
      remote text,
      created_at timestamptz NOT NULL,
      PRIMARY KEY (project_id, environment_id, path)
    )
  `;

  // What a project's own files are encrypted with, sealed itself.
  yield* sql`
    CREATE TABLE workspace_keys (
      project_id uuid PRIMARY KEY REFERENCES projects ON DELETE CASCADE,
      sealed bytea NOT NULL
    )
  `;

  // `content` is encrypted, and bound to the row by its ID. Names and sizes are not secret.
  yield* sql`
    CREATE TABLE workspace_files (
      id uuid PRIMARY KEY,
      project_id uuid NOT NULL REFERENCES projects ON DELETE CASCADE,
      path text NOT NULL,
      parent text NOT NULL,
      kind text NOT NULL CHECK (kind IN ('file', 'directory', 'symlink')),
      mode integer NOT NULL,
      size bigint NOT NULL DEFAULT 0,
      content bytea,
      target text,
      modified_at timestamptz NOT NULL,
      UNIQUE (project_id, path),
      CHECK ((kind = 'file') = (content IS NOT NULL)),
      CHECK ((kind = 'symlink') = (target IS NOT NULL))
    )
  `;
  yield* sql`CREATE INDEX workspace_files_parent ON workspace_files (project_id, parent)`;

  // What a person has open, folded, scrolled to and half written, by its place in the app; without a project, what they
  // have everywhere. `value` is JSON as text, as `jsonb` refuses some characters that people can type. `left_at` is
  // when its tab was found closed.
  yield* sql`
    CREATE TABLE views (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      tab text NOT NULL,
      key text NOT NULL,
      value text NOT NULL,
      changed_at timestamptz NOT NULL,
      left_at timestamptz,
      UNIQUE NULLS NOT DISTINCT (project_id, tab, key)
    )
  `;
});
