import * as Schema from "effect/Schema";

import { PLUGIN_ID } from "./limits.ts";
import { PluginId } from "./Plugin.ts";

/**
 * What links call the pages of the settings and the parts of them, also those that are pages of the app by now, such as
 * `environments`. They stay as they are: old messages and bookmarks have them.
 */
export const SettingsPageName = Schema.Literals([
  "general",
  "notifications",
  "models",
  "apis",
  "agents",
  "tasks",
  "profiles",
  "skills",
  "connections",
  "coding",
  "issues",
  "chats",
  "browsers",
  "passwords",
  "mcp",
  "hosts",
  "keychain",
  "access",
  "zones",
  "policies",
  "approvals",
  "permissions",
  "appearance",
  "view",
  "panels",
  "shortcuts",
  "plugins",
  "environment-providers",
  "other-environments",
  "other",
  "server",
  "files",
  "security",
  "diagnostics",
  "updates",
  "desktop",
  "licenses",
  "environments",
  "sandboxes",
  "templates",
  "projects",
  "automations",
  "events",
]);
export type SettingsPageName = typeof SettingsPageName.Type;
export const isSettingsPageName = Schema.is(SettingsPageName);

/** That of a plugin itself. What it has a page for by its purpose, such as notes, goes by its ID alone. */
export const PluginPageId = Schema.String.check(Schema.isPattern(new RegExp(`^plugin\\.${PLUGIN_ID}$`))).pipe(
  Schema.brand("PluginPageId"),
);
export type PluginPageId = typeof PluginPageId.Type;
export const isPluginPageId = Schema.is(PluginPageId);
export const pluginPageId = (id: PluginId): PluginPageId => PluginPageId.make(`plugin.${id}`);

/** One of these, or what a plugin has. */
export const SettingsPageId = Schema.Union([SettingsPageName, PluginPageId, PluginId]);
export type SettingsPageId = typeof SettingsPageId.Type;

/** Where in the settings something is. */
export const SettingsPlace = Schema.Struct({
  page: SettingsPageId,
  /** Its row there, if it has one. */
  row: Schema.NullOr(Schema.String),
});
export type SettingsPlace = typeof SettingsPlace.Type;
