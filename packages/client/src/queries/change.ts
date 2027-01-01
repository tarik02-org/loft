import type { ChangedRows } from "@loft/domain/Change";
import { isServerAway, orAway } from "@loft/plugin/client/ask";
import { useSteadyMutation } from "@loft/plugin/client/change";
import { answered } from "@loft/utils/answering";
import type { Answering } from "@loft/utils/answering";
import { useQueryClient } from "@tanstack/react-query";
import * as Effect from "effect/Effect";

import type { Key } from "#/connection/keys.ts";
import { readRows } from "#/queries/rows.ts";

/** A list, or some rows of a long one. */
type Read = Key | ChangedRows;

interface ChangeOptions<Input, Output> {
  /**
   * What has to be right as the change ends, as it is shown then, or gone to; and what the server never tells of, such as
   * passkeys, or a secret that was replaced. Of all else it tells a moment later. What nobody looks at is not asked for.
   */
  readonly reads: ReadonlyArray<Read> | ((output: Output, input: Input) => ReadonlyArray<Read>);
  /** Changes of the same one go one after another. */
  readonly scope?: string;
}

/** A change to the server. It ends once the lists that it names are read again, those that somebody looks at. */
export function useChange<Input, Output>(
  change: (input: Input) => Answering<Output>,
  { reads, scope }: ChangeOptions<Input, Output>,
) {
  const cache = useQueryClient();
  return useSteadyMutation({
    mutationFn: (input: Input) => {
      const changing = change(input);
      return answered(Effect.isEffect(changing) ? orAway(changing) : changing);
    },
    ...(scope === undefined ? {} : { scope: { id: scope } }),
    onSuccess: (output, input) =>
      Promise.all(
        (typeof reads === "function" ? reads(output, input) : reads).map((read) =>
          "topic" in read ? readRows(read) : cache.invalidateQueries({ queryKey: read }),
        ),
      ),
  });
}

/**
 * What a change waits for that is shown as it was wanted until all is read again. Without the server nothing can be read,
 * and that it failed is not told before this has ended.
 */
export const untilRead = (error: unknown, reading: Promise<unknown>): Promise<unknown> | undefined =>
  isServerAway(error) ? undefined : reading;

/** What a person was shown, and what they want in its place. Only what differs is sent. */
export interface Edited<Shown, Wanted = Shown> {
  readonly shown: Shown;
  readonly wanted: Wanted;
}
