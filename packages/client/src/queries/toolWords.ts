import { wordsAfter } from "@loft/domain/ToolWords";
import type { SayOfTools, ToolWords } from "@loft/domain/ToolWords";
import { ask } from "@loft/plugin/host/ask";
import { SHOWN_HERE, useSteadyMutation } from "@loft/plugin/client/change";
import { useMutationState, useQuery, useQueryClient } from "@tanstack/react-query";

import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import { untilRead } from "#/queries/change.ts";
import { toldBy } from "#/queries/followChanges.ts";

const NOTHING: Omit<ToolWords, "set"> = { categories: {}, tools: {} };
const SAY_KEY = ["say of tools"];

/** What is said of the tools of a set, and what says more: as it is shown while it is saved, and why it was not. */
export function useToolWords(set: string) {
  const cache = useQueryClient();
  const { data, error } = useQuery({ ...toldBy(KEYS.toolWords), queryFn: () => ask(loft["tools.words"]()) });
  const say = useSteadyMutation({
    mutationKey: SAY_KEY,
    // Each goes after the one before, and is on its way until what the server has is read again.
    scope: { id: "say of tools" },
    mutationFn: (change: SayOfTools) => ask(loft["tools.say"](change)),
    onSettled: (_answer, why) => untilRead(why, cache.invalidateQueries({ queryKey: KEYS.toolWords })),
  });
  const onTheirWay = useMutationState<SayOfTools | undefined>({
    filters: { mutationKey: SAY_KEY, status: "pending" },
    // SAFETY: only this hook has the key.
    select: ({ state }) => state.variables as SayOfTools | undefined,
  });
  return {
    words: onTheirWay.reduce<Omit<ToolWords, "set">>(
      (words, change) => (change?.set === set ? wordsAfter(words, change) : words),
      data?.find((one) => one.set === set) ?? NOTHING,
    ),
    isKnown: data !== undefined,
    say: (of: SayOfTools["of"]) => {
      say.mutate({ set, of }, { failed: SHOWN_HERE });
    },
    problem: say.error === null ? error : { message: `Couldn't change the tool: ${say.error.message}` },
  };
}
