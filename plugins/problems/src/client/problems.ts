import type { EnvironmentId } from "@loft/domain/Environment";
import { asking } from "@loft/plugin/client/ask";
import { usePluginChange } from "@loft/plugin/client/change";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import { makePluginContext } from "@loft/plugin/client/shared";
import { useQuery } from "@tanstack/react-query";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";

import { PROBLEMS } from "../Problem.ts";
import type { ProblemId, ProblemState } from "../Problem.ts";
import { ProblemRpcs, SENT_AGAIN } from "../ProblemRpcs.ts";
import type { WorkWith } from "../ProblemRpcs.ts";
import { TOPICS } from "../topics.ts";

/** Asks the server's half. */
export const makeProblems = Effect.map(clientOf(ProblemRpcs, SENT_AGAIN), (client) => ({ client }));

/** What the plugin knows here, for whatever draws it. */
export class Client extends Context.Service<Client, Effect.Success<typeof makeProblems>>()("problems/Client") {}
export const { within, useShared } = makePluginContext<Effect.Success<typeof makeProblems>>();
const useClient = () => useShared().client;

/** The server tells when these are to be read again. */
const toldBy = (...of: ReadonlyArray<string>) => ({
  queryKey: [PROBLEMS, TOPICS.problems, ...of],
  staleTime: Infinity,
});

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
