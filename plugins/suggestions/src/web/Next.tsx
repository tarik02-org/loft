import { asking } from "@loft/plugin/client/ask";
import { makePluginContext } from "@loft/plugin/client/shared";
import { clientOf } from "@loft/plugin/client/OtherHalf";
import type { HintProps } from "@loft/plugin/web/Hints";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import { ID } from "../Suggestion.ts";
import { SuggestionRpcs } from "../SuggestionRpcs.ts";

/** Asks the server's half. */
export const makeShared = Effect.fn("makeShared")(function* () {
  const client = yield* clientOf(SuggestionRpcs, { next: "read" });

  return { client };
});
export const { within, useShared } = makePluginContext<Effect.Success<ReturnType<typeof makeShared>>>();

/** What the person would probably write next, asked for once at each end of a thread. */
export function Next({ threadId, at, isWanted, children }: HintProps) {
  const { client } = useShared();
  const { data = null } = useQuery({
    queryKey: [ID, threadId, at],
    queryFn: asking(() => client.next({ threadId })),
    enabled: isWanted,
    // The server may have none yet, or none only for now.
    staleTime: ({ state }) => (typeof state.data === "string" ? Infinity : 0),
    retry: false,
  });
  return children(isWanted && data !== null ? data : undefined);
}
