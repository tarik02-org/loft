import type { EnvironmentId } from "@loft/domain/Environment";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { usePreference } from "@loft/plugin/client/view";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { useEffect } from "react";

import { PROBLEMS } from "../Problem.ts";
import type { ProblemId, ProblemLine, ProblemState } from "../Problem.ts";
import { ProblemRpcs, SENT_AGAIN } from "../ProblemRpcs.ts";
import type { WorkWith } from "../ProblemRpcs.ts";
import { TOPICS } from "../topics.ts";

/** Asks the server's half. */
export const makeProblems = Effect.fn("makeProblems")(function* () {
  const client = yield* clientOf(ProblemRpcs, SENT_AGAIN);

  return { client };
});

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<ReturnType<typeof makeProblems>>>()(
  "problems/Client",
) {}
export const { within, useShared } = makePluginContext<Effect.Success<ReturnType<typeof makeProblems>>>();
const useClient = () => useShared().client;

/** The server tells when these are to be read again. */
const toldBy = (...of: ReadonlyArray<string>) => ({
  queryKey: [PROBLEMS, TOPICS.problems, ...of],
  staleTime: Infinity,
});

const Seen = Schema.NullOr(Schema.Record(Schema.String, Schema.Finite));

/** Start at the existing backlog. After that, advance only in the zones open on the page. */
export function useSeenProblems(lines: ReadonlyArray<ProblemLine> | undefined, openZone?: string) {
  const [seen, mark] = usePreference("problems/seen", Seen, null);

  useEffect(() => {
    if (lines === undefined || (seen !== null && openZone === undefined)) {
      return;
    }

    const next = { ...seen };
    let changed = seen === null;
    for (const { zoneId, firstAt } of lines) {
      if ((seen === null || openZone === "" || zoneId === openZone) && firstAt > (next[zoneId] ?? 0)) {
        next[zoneId] = firstAt;
        changed = true;
      }
    }

    if (changed) {
      mark(next);
    }
  }, [lines, openZone, seen, mark]);

  return seen;
}

/** Those of all zones, the one that was reported last first. */
export function useProblems() {
  const client = useClient();
  return useQuery({ ...toldBy("list"), queryFn: asking(() => client.list()) });
}

export function useProblem(problemId: ProblemId) {
  const client = useClient();
  return useQuery({ ...toldBy("one", problemId), queryFn: asking(() => client.get({ problemId })) });
}

export function useAnswer() {
  const client = useClient();
  return usePluginChange(
    PROBLEMS,
    (answered: { readonly problemId: ProblemId; readonly state: ProblemState; readonly answer: string }) =>
      client.answer(answered),
  );
}

export function useJoin() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (both: { readonly problemId: ProblemId; readonly into: ProblemId }) =>
    client.join(both),
  );
}

export function useBegin() {
  const client = useClient();
  return usePluginChange(
    PROBLEMS,
    (begun: {
      readonly newId: string;
      readonly problemId: ProblemId;
      readonly text: string;
      readonly environmentIds: ReadonlyArray<EnvironmentId>;
      readonly work: WorkWith | null;
    }) => client.begin(begun),
  );
}

export function useUpdate() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (input: Parameters<typeof client.update>[0]) => client.update(input));
}

export function useComment() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (input: Parameters<typeof client.comment>[0]) => client.comment(input));
}

export function useEditComment() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (input: Parameters<typeof client.editComment>[0]) => client.editComment(input));
}

export function useDeleteComment() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (input: Parameters<typeof client.deleteComment>[0]) => client.deleteComment(input));
}

export function useDeleteReport() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (input: Parameters<typeof client.deleteReport>[0]) => client.deleteReport(input));
}

export function useDeleteProblem() {
  const client = useClient();
  return usePluginChange(PROBLEMS, (input: Parameters<typeof client.deleteProblem>[0]) => client.deleteProblem(input));
}
