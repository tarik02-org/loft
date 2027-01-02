import type { Environment } from "@loft/domain/Environment";
import type * as Thread from "@loft/domain/Thread";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { EnvironmentConnections } from "../environments/EnvironmentConnections.ts";
import { Folders } from "../folders/Folders.ts";
import { traceOf } from "../folders/work.ts";
import { environmentMeant } from "../projects/environmentMeant.ts";
import { Projects } from "../projects/Projects.ts";
import { Repositories } from "../repositories/Repositories.ts";
import type { CheckoutThere, Trace } from "../repositories/Repositories.ts";
import type { Workplace } from "./standingWords.ts";

/** Of the last calls that name a place, how many say where an agent works: it also looks elsewhere now and then. */
const MOST_TRACES = 20;

const decodeInput = Schema.decodeUnknownOption(Schema.fromJsonString(Schema.Record(Schema.String, Schema.Json)));

/** Where the last calls have been, the last one first, with those that scripts have made. */
export const tracesIn = (items: ReadonlyArray<Thread.Item>): ReadonlyArray<Trace> =>
  items
    .toReversed()
    .flatMap(({ content }) =>
      content._tag === "Assistant"
        ? content.toolCalls.toReversed()
        : content._tag === "ToolResult"
          ? (content.calls ?? []).toReversed().flatMap(({ name, input }) =>
              // What was cut says nothing.
              Option.match(decodeInput(input), {
                onNone: () => [],
                onSome: (given) => [{ name, arguments: given }],
              }),
            )
          : [],
    )
    .flatMap((call) => traceOf(call) ?? [])
    .slice(0, MOST_TRACES);

/** The checkout that most of these paths are in, the one of the first where several have as many. */
export function mostUsed(
  paths: ReadonlyArray<Pick<CheckoutThere, "environmentId" | "path">>,
  checkouts: ReadonlyArray<CheckoutThere>,
): CheckoutThere | undefined {
  const times = new Map<CheckoutThere, number>();
  for (const { environmentId, path } of paths) {
    const around = checkouts
      .filter((one) => one.environmentId === environmentId && PosixPath.isWithin(path, one.path))
      // A worktree may be inside of its repository.
      .toSorted((one, other) => other.path.length - one.path.length)[0];
    if (around !== undefined) {
      times.set(around, (times.get(around) ?? 0) + 1);
    }
  }
  const most = Math.max(...times.values());
  return [...times].find(([, count]) => count === most)?.[0];
}

/** Where the agent of a thread works, by what it did last and what Loft knows already: nothing is woken for it. */
export const makeWorkplace = Effect.fn("makeWorkplace")(function* () {
  const connections = yield* EnvironmentConnections;
  const folders = yield* Folders;
  const projects = yield* Projects;
  const repositories = yield* Repositories;

  const homeOf = Effect.fnUntraced(
    function* (environment: Environment) {
      return (yield* connections.isOpen(environment)) ? (yield* connections.status(environment)).home : undefined;
    },
    Effect.orElseSucceed(() => undefined),
  );

  return Effect.fnUntraced(
    function* ({ id, projectId }: Pick<Thread.Thread, "id" | "projectId">, items: ReadonlyArray<Thread.Item>) {
      const equipped = yield* projects.equipped(projectId, id);
      const homes = new Map<Environment, string | undefined>();
      const been = yield* Effect.forEach(
        tracesIn(items),
        Effect.fnUntraced(function* (trace) {
          const environment = environmentMeant(equipped, trace.at);
          if (environment === undefined) {
            return [];
          }
          const { paths } = yield* folders.placed({ id, projectId }, trace);
          if (!homes.has(environment)) {
            homes.set(environment, yield* homeOf(environment));
          }
          const home = homes.get(environment);
          const last = paths.at(-1);
          const path =
            last === undefined
              ? undefined
              : home !== undefined
                ? PosixPath.resolve(home, home, last)
                : last.startsWith("/")
                  ? PosixPath.normalize(last)
                  : undefined;
          return [{ environment, environmentId: environment.id, path }];
        }),
      );
      const places = been.flat();
      const checkouts = yield* repositories.checkouts(projectId);
      const checkout =
        mostUsed(
          places.flatMap(({ environmentId, path }) => (path === undefined ? [] : [{ environmentId, path }])),
          checkouts,
        ) ??
        // It names no place where it works in the folder that commands begin in.
        checkouts.find(({ environmentId }) => places[0] === undefined || environmentId === places[0].environmentId);
      const environment =
        checkout === undefined
          ? places[0]?.environment
          : equipped.environments.find((one) => one.id === checkout.environmentId);
      if (environment === undefined) {
        return undefined;
      }
      const found: Workplace = {
        environment: environment.name,
        path: checkout?.path ?? (yield* folders.beginOf({ id, projectId }, environment))?.path,
        head: checkout === undefined ? undefined : yield* repositories.head(checkout),
      };
      return found;
      // It was deleted just now.
    },
    Effect.orElseSucceed(() => undefined),
  );
});
