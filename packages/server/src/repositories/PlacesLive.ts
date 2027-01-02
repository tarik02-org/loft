import type { ProjectId } from "@loft/domain/Project";
import { repositoryOf } from "@loft/domain/Repository";
import { repositoriesIn } from "@loft/domain/Settings";
import type { Whereabouts } from "@loft/plugin/server/Projects";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Projects } from "../projects/Projects.ts";
import { Places } from "./Places.ts";
import { Repositories } from "./Repositories.ts";

/** The repositories that these remotes are of, once each. */
const namesOf = (remotes: ReadonlyArray<string | null>): ReadonlyArray<string> => [
  ...new Set(remotes.flatMap((remote) => (remote === null ? [] : (repositoryOf(remote) ?? [])))),
];

const makePlaces = Effect.fn("makePlaces")(function* () {
  const repositories = yield* Repositories;
  const projects = yield* Projects;

  const of = Effect.fn("Places.of")(function* (id: ProjectId): Effect.fn.Return<Whereabouts> {
    const { own: project, parents, environments, settings } = yield* Effect.orDie(projects.equipped(id, "any"));
    const { zoneId } = project;
    const around = {
      own: { id, name: project.name },
      parents: parents.map((parent) => ({ id: parent.id, name: parent.name })).toReversed(),
    };
    const own = yield* repositories.checkouts(id);
    const seen = yield* repositories.remotes([id, ...parents.map((parent) => parent.id)]);
    const here = namesOf(own.map(({ remote }) => remote));
    return {
      ...around,
      zone: {
        id: zoneId,
        repositories: here,
        allRepositories: [
          ...new Set([
            ...here,
            ...namesOf(repositoriesIn(settings).map(({ value }) => value)),
            ...namesOf(seen.map(({ remote }) => remote)),
          ]),
        ],
        environments: environments.map(({ id: environmentId, name }) => ({ id: environmentId, name })),
      },
    };
  });

  const repositoriesInPlaces = Effect.map(repositories.remotes(), (found) => {
    const known = found.flatMap(({ zoneId, remote }) => {
      const repository = repositoryOf(remote);
      return repository === undefined ? [] : [{ zoneId, repository }];
    });
    return [...new Map(known.map((one) => [`${one.zoneId} ${one.repository}`, one])).values()].toSorted((one, other) =>
      one.repository < other.repository ? -1 : 1,
    );
  });

  return Places.of({ of, repositories: repositoriesInPlaces });
});

export const PlacesLive = Layer.effect(Places, makePlaces());
