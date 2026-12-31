import { passingOver, throughOutages } from "@loft/database/statements";
import type { EnvironmentId } from "@loft/domain/Environment";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Catalog } from "../catalog/Catalog.ts";
import { Changes } from "../changes/Changes.ts";
import { ComputerLinks } from "./ComputerLinks.ts";
import { EnvironmentShells } from "./EnvironmentShells.ts";

/**
 * Has the catalog know which shells there are. Loft looks where something begins anyway, as looking would wake a sandbox.
 * Only at a computer that is new it looks at once: the first agent there is told of them, too.
 */
export const KeptShellsLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const catalog = yield* Catalog;
    const links = yield* ComputerLinks;
    const shells = yield* EnvironmentShells;
    const { topics } = yield* Changes;

    const look = Effect.fnUntraced(
      function* (id: EnvironmentId, isNewOnly: boolean) {
        const environment = yield* catalog.environment(id);
        if (!isNewOnly || environment.shells === undefined) {
          yield* throughOutages(Effect.flatMap(shells.found(environment), (all) => catalog.noteShells(id, all)));
        }
      },
      Effect.ignore({ log: "Debug", message: "The shells of an environment were not looked for" }),
      passingOver("Nobody knows which shells an environment has"),
    );
    const lookAtNew = Effect.flatMap(
      links.present,
      Effect.forEach((id) => look(id, true), { discard: true }),
    );

    yield* shells.news.pipe(
      Stream.runForEach(({ id }) => look(id, false)),
      Effect.forkScoped,
    );
    yield* topics.pipe(
      Stream.filter((all) => all.includes("computers")),
      Stream.runForEach(() => lookAtNew),
      Effect.forkScoped,
    );
  }),
);
