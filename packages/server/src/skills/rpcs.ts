import { SkillRpcs } from "@loft/domain/SkillRpcs";
import * as Effect from "effect/Effect";

import { once } from "@loft/database/once";
import { ServerSkills } from "./ServerSkills.ts";
import { Skills } from "./Skills.ts";

export const skillRpcs = SkillRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* Skills;
    const ofServers = yield* ServerSkills;
    const made = (newId: string) => Effect.map(store.hasMadeAs(newId), (hasMade) => (hasMade ? true : undefined));
    return SkillRpcs.of({
      "skills.list": () => store.list,
      "skills.setScope": ({ name, scope }) => store.setScope(name, scope),
      "skills.files": ({ name }) => store.files(name),
      "skills.servers": () => store.servers,
      "skills.ofServer": ({ server }) => ofServers.of(server),
      "skills.refs": (repository) => store.refs(repository),
      "skills.folders": (repository) => store.folders(repository),
      "skills.look": ({ place }) => store.look(place),
      "skills.choose": ({ newId, ...chosen }) =>
        Effect.asVoid(once(newId, made, Effect.as(store.choose(chosen, newId), true))),
      "skills.write": ({ newId, ...skill }) =>
        Effect.asVoid(once(newId, made, Effect.as(store.write(skill, newId), true))),
      "skills.edit": ({ name, ...change }) => store.edit(name, change),
      "skills.check": ({ name }) => store.check(name),
      "skills.remove": ({ names }) => store.remove(names),
    });
  }),
);
