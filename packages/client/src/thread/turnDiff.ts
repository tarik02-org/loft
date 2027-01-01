import type { ThreadId, Turn } from "@loft/domain/Thread";
import { ask } from "@loft/plugin/host/ask";
import * as Effect from "effect/Effect";
import { skipToken, useQuery } from "@tanstack/react-query";

import { queryClient } from "#/connection/client.ts";
import { KEYS } from "#/connection/keys.ts";
import { loft } from "#/connection/rpc.ts";
import type { TurnDiffTab } from "#/tabs/tabParams.ts";
import { readWhole } from "#/thread/longParts.ts";
import { changesOf } from "#/timeline/callTexts.ts";
import { changedFiles } from "#/timeline/changedFiles.ts";
import { callIn, shownTurn } from "#/timeline/entries.ts";
import type { ChangedFile } from "#/timeline/row.ts";
import { surroundings } from "#/timeline/surroundings.ts";

type Address = typeof TurnDiffTab.Type;

const key = (address: Address) => [...KEYS.turnDiff, address];

export const pathOfChange = ({ at, path }: ChangedFile) => (at === undefined ? path : `${at}:/${path}`);

/** A complete turn is already here when opened from its card. A restored tab reads it from history. */
export function turnAddress(threadId: ThreadId, turn: Turn): Address {
  const { first, startedAt, ordinal, items } = turn;
  const address = { threadId, first, startedAt, ordinal, last: items.at(-1)?.position ?? first };
  if (items[0]?.position === first) {
    queryClient.setQueryData(key(address), turn);
  }
  return address;
}

function editsOf(threadId: ThreadId, turn: Turn) {
  const turns = [turn];
  const around = surroundings({ turns, live: { partial: null, tools: [] }, children: [], requests: [] });
  const { entries } = shownTurn(turn, around(turn), undefined, callIn(turns));
  const { edited } = changedFiles(entries, turn.files, turn.compared);

  return Effect.forEach(
    edited,
    ({ file, calls }) =>
      Effect.gen(function* () {
        const fragments = yield* Effect.forEach(calls, ({ item, content }) =>
          Effect.gen(function* () {
            const index = content.index ?? 0;
            const whole = item === undefined ? undefined : yield* readWhole(threadId, item, `/toolCalls/${index}`);
            const call = whole?._tag === "Assistant" ? whole.toolCalls[index] : undefined;
            return changesOf(call === undefined ? content : { ...content, call });
          }),
        );
        return { file, changes: fragments.flat() };
      }),
    { concurrency: 4 },
  );
}

export function useTurnDiff(address: Address) {
  const { threadId, first, last, startedAt } = address;
  const { data: turn, error } = useQuery({
    queryKey: key(address),
    staleTime: Infinity,
    queryFn: () =>
      ask(loft["threads.turns"]({ threadId, from: first, before: last + 1 })).then(
        ({ turns }) => turns.find((one) => one.first === first && one.startedAt === startedAt) ?? null,
      ),
  });

  const edits = useQuery({
    queryKey: [...key(address), "edits"],
    staleTime: Infinity,
    queryFn: turn === undefined || turn === null ? skipToken : () => ask(editsOf(threadId, turn)),
  });
  return { files: turn?.files, edits: edits.data, missing: turn === null, error: error ?? edits.error };
}
