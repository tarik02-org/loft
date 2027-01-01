import type { ProjectId } from "@loft/domain/Project";
import { inFamily } from "@loft/domain/projectTree";
import type { ChangedFile } from "@loft/domain/Repository";
import { ToolFailure } from "@loft/engine/Tool";
import type { ToolCall } from "@loft/engine/Tool";
import { Caller } from "@loft/plugin/server/Caller";
import { Projects } from "@loft/plugin/server/Projects";
import { Work } from "@loft/plugin/server/Work";
import * as Effect from "effect/Effect";

import type { Checkout } from "../Changes.ts";
import { CheckoutChanges } from "./CheckoutChanges.ts";

const MOST_FILES = 300;

const lineOf = ({ path, from, kind, added, removed }: ChangedFile): string =>
  `${kind} ${from === null ? "" : `${from} -> `}${path}${added === null ? "" : ` (+${added} -${removed ?? 0})`}`;

/** Tells an agent what has changed in the checkouts of a project that a message speaks of. */
export const makeTellingChanges = Effect.fn("makeTellingChanges")(function* () {
  const { checkouts, changes } = yield* CheckoutChanges;
  const projects = yield* Projects;
  const work = yield* Work;

  /** Anybody may write a link, and a thread may have it from another zone. */
  const mayRead = Effect.fnUntraced(function* (id: ProjectId, { callId }: Pick<ToolCall, "callId">) {
    const { threadId, projectId } = yield* Caller;
    const all = yield* projects.list;
    const own = all.find((one) => one.id === projectId);
    const other = all.find((one) => one.id === id);
    const isNear = own !== undefined && other !== undefined && own.zoneId === other.zoneId && inFamily(own, other);
    return isNear && (yield* work.reachOf({ threadId, callId })).hasProject(id);
  });

  const tell = ({ id, path, environment }: Checkout) => {
    const place = `## ${path} at ${environment}`;
    return changes(id, { since: "branch", counted: "all" }).pipe(
      // There may be no main branch to compare with.
      Effect.catchTag("RepositoryProblem", () => changes(id, { since: "commit", counted: "all" })),
      Effect.map(({ branch, base, files, isCut }) =>
        [
          place,
          `Branch ${branch ?? "none"}, ${base === null ? "since the last commit" : `since it left ${base}`}:`,
          ...(files.length === 0 ? ["Nothing has changed."] : files.slice(0, MOST_FILES).map(lineOf)),
          ...(isCut || files.length > MOST_FILES ? ["[there are more]"] : []),
        ].join("\n"),
      ),
      Effect.catchTag(["RepositoryProblem", "NotFound", "EnvironmentUnavailable"], ({ message }) =>
        Effect.succeed(`${place}\nIt could not be looked at: ${message}`),
      ),
    );
  };

  return Effect.fn("tellingChanges")(function* (id: ProjectId, call: Pick<ToolCall, "callId">) {
    if (!(yield* mayRead(id, call))) {
      return yield* new ToolFailure({ message: "It is gone, or in a zone this conversation cannot reach." });
    }
    const all = yield* Effect.forEach(yield* checkouts(id), tell);
    return ["# What has changed", ...(all.length === 0 ? ["No repository is known there."] : all)].join("\n\n");
  });
});
