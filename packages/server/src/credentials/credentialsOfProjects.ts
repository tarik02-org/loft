import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { Belongings } from "../projects/Belongings.ts";
import { Credentials } from "./Credentials.ts";

/** Has people told how many go with a project before it is deleted. */
export const CredentialsOfProjectsLive = Layer.effectDiscard(
  Effect.gen(function* () {
    const { list } = yield* Credentials;
    yield* (yield* Belongings).register({
      one: "credential",
      several: "credentials",
      of: (ids) =>
        Effect.map(list, (all) =>
          ids.map((projectId) => ({
            projectId,
            zoneId: null,
            count: all.filter((one) => one.projectId === projectId).length,
          })),
        ),
    });
  }),
);
