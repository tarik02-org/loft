import { calledOf } from "@loft/domain/Who";
import { WhoIs } from "@loft/plugin/server/WhoIs";
import type { WhoIsOfPlugin } from "@loft/plugin/server/WhoIs";
import * as Effect from "effect/Effect";

import { Contacts } from "./Contacts.ts";

/** Who somebody is by their account in a service, as work in the project may know them. */
export const whoIsIn = (contacts: Contacts["Service"]): WhoIsOfPlugin => ({
  of: Effect.fnUntraced(function* ({ who, projectId }) {
    const [id] = yield* contacts.idsOf([who]);
    const root = id === undefined ? undefined : yield* contacts.rootOf(id);
    const [found] = root === undefined ? [] : yield* contacts.lines([root], yield* contacts.forProject(projectId));
    return found?.isHere === true
      ? { name: found.line.name ?? calledOf(who), note: found.line.note, isBot: found.line.isBot }
      : undefined;
  }),
});

export const whoIs = WhoIs.addMade(Effect.map(Contacts, whoIsIn));
