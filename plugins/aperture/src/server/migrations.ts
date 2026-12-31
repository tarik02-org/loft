import type { Topics } from "@loft/plugin/server/Tables";
import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

import type { TOPICS } from "../topics.ts";

/**
 * - `servers`: Apertures. The token is a credential of Loft, and `name` is by which settings and agents speak of one.
 * - `browsers`: sessions there that projects work with. One is written before its session is made, so that none is
 *   lost when the server stops in between: `session_id` is null until then. Without a project, which was deleted, it
 *   is there only until its session is deleted too. Its tunnel is held by one server at a time (`tunnel_by`), which says
 *   again and again that it is there.
 * - `tabs`: those of browsers, as they were seen last, so that a browser need not be woken to tell of them. One that a
 *   person closed while its browser slept `is_unwanted`: it is closed there as soon as the browser is seen again.
 * - `icons`: of the sites that they show.
 * - `ports`: those of environments that somebody has opened to the browsers of a project. One that a command of the
 *   project listens on is open without that.
 * - `addresses`: those that stand for such a port in these browsers, as `writeAddress` writes them.
 * - `proxies`: a login for one is a credential of Loft. Browsers know a way out by its `way`, `proxy/<id>`, also once the
 *   proxy is gone: they do not go out another way by themselves.
 * - `browser_ways`: through what a browser goes out to a `site`, `*` for all.
 */
const Tables = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  yield* sql`
    CREATE TABLE plugin_aperture.servers (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      address text NOT NULL,
      credential text NOT NULL,
      account text NOT NULL,
      place text,
      place_id text,
      created_at timestamptz NOT NULL,
      name text NOT NULL UNIQUE,
      UNIQUE (address, credential)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.browsers (
      id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
      server_id uuid NOT NULL REFERENCES plugin_aperture.servers ON DELETE CASCADE,
      project_id uuid REFERENCES projects ON DELETE SET NULL,
      session_id text,
      label text NOT NULL,
      made boolean NOT NULL,
      goes boolean NOT NULL,
      used_at timestamptz NOT NULL,
      created_at timestamptz NOT NULL,
      tunnel_by uuid,
      tunnel_until timestamptz,
      UNIQUE (server_id, session_id, project_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.tabs (
      browser_id uuid REFERENCES plugin_aperture.browsers ON DELETE CASCADE,
      tab integer,
      title text NOT NULL,
      url text NOT NULL,
      is_open boolean NOT NULL,
      is_unwanted boolean NOT NULL DEFAULT false,
      closed_at timestamptz,
      PRIMARY KEY (browser_id, tab)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.icons (
      browser_id uuid REFERENCES plugin_aperture.browsers ON DELETE CASCADE,
      site text,
      type text NOT NULL,
      bytes bytea NOT NULL,
      PRIMARY KEY (browser_id, site)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.ports (
      project_id uuid REFERENCES projects ON DELETE CASCADE,
      environment_id uuid REFERENCES environments ON DELETE CASCADE,
      port integer CHECK (port BETWEEN 1 AND 65535),
      PRIMARY KEY (project_id, environment_id, port)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.addresses (
      project_id uuid,
      address text,
      environment_id uuid NOT NULL,
      port integer NOT NULL,
      PRIMARY KEY (project_id, address),
      FOREIGN KEY (project_id, environment_id, port) REFERENCES plugin_aperture.ports ON DELETE CASCADE
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.proxies (
      id uuid PRIMARY KEY,
      name text NOT NULL UNIQUE,
      address text NOT NULL,
      credential text,
      all_zones boolean NOT NULL DEFAULT false
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.proxy_zones (
      proxy_id uuid REFERENCES plugin_aperture.proxies ON DELETE CASCADE,
      zone_id uuid REFERENCES zones ON DELETE CASCADE,
      PRIMARY KEY (proxy_id, zone_id)
    )
  `;
  yield* sql`
    CREATE TABLE plugin_aperture.browser_ways (
      browser_id uuid REFERENCES plugin_aperture.browsers ON DELETE CASCADE,
      site text,
      way text NOT NULL,
      PRIMARY KEY (browser_id, site)
    )
  `;
});

/** What the app sees of the tables, and the columns that only the server looks at. */
export const topics = {
  servers: { servers: [] },
  browsers: { browsers: ["used_at", "tunnel_by", "tunnel_until"], tabs: ["is_unwanted"] },
  ports: { ports: [], addresses: [] },
  ways: { proxies: [], proxy_zones: [], browser_ways: [] },
  // They are in no table.
  statuses: {},
} satisfies Record<keyof typeof TOPICS, Topics[string]>;

export const migrations = { "0001_Tables": Tables };
