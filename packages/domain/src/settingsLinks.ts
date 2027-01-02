import * as Schema from "effect/Schema";

import type { Holding } from "./Policy.ts";
import { ProjectId } from "./ProjectId.ts";
import { SettingsPageId } from "./SettingsPlace.ts";
import { ZoneId } from "./ZoneId.ts";

/** A page of the settings, or a row there, for one of the places that have some. */
export interface SettingsTarget {
  readonly at: Holding;
  readonly page: SettingsPageId;
  readonly row?: string;
}

const ID = /^(?:(?<kind>zone|project)\/(?<of>[\w-]+)\/)?(?<page>[^/]+)(?:\/(?<row>.+))?$/s;
const isPage = Schema.is(SettingsPageId);

const before = (at: Holding): string => {
  switch (at._tag) {
    case "Everywhere":
      return "";
    case "Zone":
      return `zone/${at.zoneId}/`;
    case "Project":
      return `project/${at.projectId}/`;
  }
};

/** What a mention has for an ID: `general/part:settle`, or `zone/<id>/general/part:settle`. */
export const settingsId = ({ at, page, row }: SettingsTarget): string =>
  `${before(at)}${page}${row === undefined ? "" : `/${row}`}`;

export function parseSettingsId(id: string): SettingsTarget | undefined {
  const { kind, of = "", page, row } = ID.exec(id)?.groups ?? {};
  // One that lacks its page would else be read as a page with that name.
  if (!isPage(page) || page === "zone" || page === "project") {
    return undefined;
  }
  const at: Holding =
    kind === "zone"
      ? { _tag: "Zone", zoneId: ZoneId.make(of) }
      : kind === "project"
        ? { _tag: "Project", projectId: ProjectId.make(of) }
        : { _tag: "Everywhere" };
  return { at, page, ...(row === undefined ? {} : { row }) };
}
