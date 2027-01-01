import type { PluginId } from "@loft/domain/Plugin";
import type * as Migrator from "effect/sql/Migrator";

/** Tables of the plugin by a name for what they show, each with the columns that nobody is shown. */
export type Topics = Readonly<Record<string, Readonly<Record<string, ReadonlyArray<string>>>>>;

/** By number and name, such as `0001_Notes`. */
export type Migrations = Parameters<typeof Migrator.fromRecord>[0];

/**
 * The tables of a plugin, in a schema of their own. They are brought up to date before its layer is built. They may refer
 * to `threads (id)` and `projects (id)`, to go with them, and to `environments (id)` and `zones (id)`, which are not
 * removed then; the rest of Loft's tables may change any time. The database keeps to that also while the plugin is off.
 */
export interface Tables {
  readonly migrations: Migrations;
  /**
   * Migrations after which an older version of this plugin cannot work any more. They only run when no other server
   * works on the database.
   */
  readonly takingAway?: ReadonlyArray<string>;
  /**
   * When one of these changes, the app reads again what it asked for with a query key that begins with the plugin's ID and
   * the topic.
   */
  readonly topics?: Topics;
}

/** The PostgreSQL schema that has the plugin's tables. */
export const schemaOf = (id: PluginId): string => `plugin_${id.replaceAll("-", "_")}`;
