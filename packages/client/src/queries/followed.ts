import { useFork } from "@loft/plugin/client/effects";
import * as Effect from "effect/Effect";
import type { RpcClientError } from "effect/rpc/RpcClientError";
import type * as Stream from "effect/Stream";
import { useEffectEvent, useState } from "react";

import { following } from "#/connection/rpc.ts";

interface Following<Told, Known, E> {
  /** The same function for as long as it is of the same thing: another one is followed anew. */
  readonly stream: () => Stream.Stream<Told, E | RpcClientError>;
  /** What is known once more was told. */
  readonly take: (known: Known | undefined, told: Told) => Known;
  readonly isShown?: boolean;
}

/** What a stream of the server tells, for as long as somebody looks; what was known last after that. */
export function useFollowed<Told, Known, E>({
  stream,
  take,
  isShown = true,
}: Following<Told, Known, E>): Known | undefined {
  const [known, setKnown] = useState<Known>();
  const add = useEffectEvent((told: Told) => {
    setKnown((before) => take(before, told));
  });
  useFork(
    () =>
      isShown
        ? following(stream, (told) =>
            Effect.sync(() => {
              add(told);
            }),
          )
        : undefined,
    [stream, isShown],
  );
  return known;
}
