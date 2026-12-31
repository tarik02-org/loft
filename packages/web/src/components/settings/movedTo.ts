import type { ProjectId } from "@loft/domain/Project";

import type { SettingsPageName } from "@loft/domain/SettingsPlace";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { Pages } from "@loft/plugin/web/Pages";
import * as Schema from "effect/Schema";

import { PARTS } from "#/components/projects/parts.ts";
import { partKey } from "#/components/frame/page.ts";
import { addedAt, addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";

const Moved = Schema.Literals([
  "projects",
  "automations",
  "events",
  "environments",
  "sandboxes",
  "templates",
  "environment-providers",
  "other-environments",
] satisfies ReadonlyArray<SettingsPageName>);
const isMoved = Schema.is(Moved);

/** Which of these a link means: also one to a part of a page that was in the settings, or to a plugin. */
const meant = (section: string, row: string | undefined, contributed: ReadonlyArray<Contributed>) => {
  const [, part] = /^page:(.+)$/.exec(row ?? "") ?? [];
  return isMoved(section)
    ? { section, row }
    : addedTo(contributed, EnvironmentServers).some(({ plugin }) => plugin === section)
      ? { section: "environment-providers" as const, row }
      : isMoved(part)
        ? { section: part, row: undefined }
        : undefined;
};

/** The page of the app that a plugin has, by a link to one that it had in the settings, or to a row on that. */
const pageOfPlugin = (section: string, row: string | undefined, contributed: ReadonlyArray<Contributed>) => {
  const found = addedAt(contributed, Pages, "app").find(({ plugin }) => plugin === section);
  return found && ({ to: "/pages/$plugin", params: { plugin: found.plugin }, search: { row } } as const);
};

/** Where a link to the settings leads that means one of these; nothing for one that is in the settings. */
export function movedTo(
  linked: string,
  wanted: string | undefined,
  projects: ReadonlyArray<{ readonly id: ProjectId }>,
  contributed: ReadonlyArray<Contributed>,
) {
  const found = meant(linked, wanted, contributed);
  if (found === undefined) {
    return pageOfPlugin(linked, wanted, contributed);
  }
  const { section, row } = found;
  const project = projects.find(({ id }) => id === row);
  switch (section) {
    case "projects":
      return project === undefined
        ? ({ to: "/projects", search: {} } as const)
        : ({ to: "/projects/$projectId/about", params: { projectId: project.id }, search: {} } as const);
    case "automations":
      return { to: "/projects", search: { view: "automations", row } } as const;
    case "events":
      return {
        to: "/projects",
        search: { view: "automations", row: row ?? PARTS.events.id },
      } as const;
    case "environments":
      return { to: "/environments", search: { row } } as const;
    case "sandboxes":
      return { to: "/sandboxes", search: { row } } as const;
    case "templates":
      return { to: "/environments", search: { row: row ?? partKey(section) } } as const;
    case "environment-providers":
    case "other-environments":
      return { to: "/environments", search: { row: row ?? partKey("environment-providers") } } as const;
  }
}
