import type { ProjectId } from "@loft/domain/Project";
import type { SettingsPageName } from "@loft/domain/SettingsPlace";
import { addedAt, addedTo } from "@loft/plugin/host/contributed";
import type { Contributed } from "@loft/plugin/host/contributed";
import { EnvironmentServers } from "@loft/plugin/web/EnvironmentServers";
import { Pages } from "@loft/plugin/web/Pages";
import * as Schema from "effect/Schema";

import { partKey } from "#/components/frame/page.ts";
import { PARTS } from "#/components/projects/parts.ts";
import { KINDS } from "#/components/settings/connections/kinds.ts";
import { allServices } from "#/components/settings/connections/services.ts";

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

const CONNECTION_ALIASES: Readonly<Record<string, string>> = {
  chat: "chats",
  issues: "coding",
};
const CONNECTION_KINDS: ReadonlySet<string> = new Set(KINDS.map(({ name }) => name));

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

/** Resolves a former settings connection section (or service/plugin name) to the new `/connections` page. */
function connectionRedirect(
  section: string,
  row: string | undefined,
  place: string | undefined,
  contributed: ReadonlyArray<Contributed>,
) {
  const services = allServices(contributed);
  const [, part] = section === "connections" ? (/^page:(.+)$/.exec(row ?? "") ?? []) : [];
  const name = part ?? section;
  const kind = CONNECTION_ALIASES[name] ?? name;
  const service = services.find((one) => one.name === name) ?? services.find((one) => one.plugin === name);
  const target = CONNECTION_KINDS.has(kind)
    ? kind
    : service === undefined
      ? undefined
      : services.some((one) => one !== service && one.for === service.for)
        ? service.name
        : service.for;
  if (target === undefined && section !== "connections") {
    return undefined;
  }
  return { to: "/connections", search: { section: target, row: part === undefined ? row : undefined, place } } as const;
}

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
  place?: string | undefined,
) {
  const found = meant(linked, wanted, contributed);
  if (found === undefined) {
    return connectionRedirect(linked, wanted, place, contributed) ?? pageOfPlugin(linked, wanted, contributed);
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
