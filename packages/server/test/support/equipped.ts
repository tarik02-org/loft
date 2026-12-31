import { ZoneId } from "@loft/domain/Zone";
import { resolve } from "@loft/domain/Settings";
import { projectOf } from "@loft/domain/testing/threads";

import type { Equipped } from "../../src/projects/Projects.ts";

const NOTHING_SAID = resolve([]);

/** What a project can use, with nothing there and nothing said but what is given. */
export const equippedOf = (id: string, more: Partial<Equipped> = {}): Equipped => {
  const { settings = NOTHING_SAID } = more;
  return {
    own: projectOf(id),
    parents: [],
    environments: [],
    settings,
    layers: [],
    view: { zoneId: ZoneId.make("a-zone"), words: [], settings, attached: new Set() },
    ...more,
  };
};
