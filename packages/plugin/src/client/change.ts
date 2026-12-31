import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { MutateOptions, UseMutationOptions } from "@tanstack/react-query";
import { answered, answerOf } from "@loft/utils/answering";
import type { Reason } from "@loft/utils/Reason";
import type * as Effect from "effect/Effect";
import { useContext, useRef } from "react";

import { FailuresContext } from "../host/failures.ts";
import { missing } from "../host/missing.ts";

/** What is changed is known for as long as that is on its way. */
type Going<Input> =
  | { readonly isPending: true; readonly variables: Input }
  | { readonly isPending: false; readonly variables: Input | undefined };

/**
 * The component that starts a change draws its `error` where the person looks. It has only that of the last one, so the
 * person is told of one before that, which failed since.
 */
export const SHOWN_HERE: unique symbol = Symbol("shown here");
/** Nobody has pressed anything, or what is wrong is seen anyway: say in a comment why. */
export const UNSAID: unique symbol = Symbol("unsaid");

export interface Started<Output, Input, Before> extends Pick<
  MutateOptions<Output, Error, Input, Before>,
  "onSuccess" | "onError"
> {
  /**
   * What the person is told if it fails, before the reason: `The project was not renamed`. A row, a menu and a key have no
   * room of their own for that. It is told each time, also once whoever has started it is gone from the page.
   */
  readonly failed: string | typeof SHOWN_HERE | typeof UNSAID;
}

/**
 * As `useMutation`, which answers with another object each time: whatever holds that would be drawn anew with it, such as
 * each row of the sidebar for its menu. This one stays the same until something in it changes.
 */
export function useSteadyMutation<Output, Input, Before>(options: UseMutationOptions<Output, Error, Input, Before>) {
  const tellFailure = useContext(FailuresContext);
  const { mutateAsync, reset, data, error, isPending, variables } = useMutation(options);
  const last = useRef(0);
  // Its own `mutate` tells only of the last one, and only while the component is there.
  const mutate = (input: Input, { failed, ...more }: Started<Output, Input, Before>): void => {
    last.current += 1;
    const nth = last.current;
    mutateAsync(input, more).catch((reason: unknown) => {
      if (typeof failed === "string") {
        (tellFailure ?? missing())(failed, reason);
      } else if (failed === SHOWN_HERE && nth !== last.current) {
        (tellFailure ?? missing())("Couldn't save your previous change", reason);
      }
    });
  };
  // SAFETY: the library gives both together, which is lost where they are taken apart.
  const going = { isPending, variables } as Going<Input>;
  return {
    mutate,
    mutateAsync,
    /** The same as an effect, for the button of a dialog, or what goes on after it. Whoever runs it tells of a failure. */
    run: (input: Input, more?: Pick<Started<Output, Input, Before>, "onSuccess" | "onError">) =>
      answerOf(() => mutateAsync(input, { ...more })),
    reset,
    data,
    error,
    ...going,
  };
}

/** A change that is an effect, with what the page shows of it: that it goes on, and why it failed. */
export const useChanging = <Input, Output>(
  change: (input: Input) => Effect.Effect<Output, Reason>,
  options: Pick<UseMutationOptions<Output, Error, Input>, "onSuccess" | "onError"> = {},
) => useSteadyMutation({ ...options, mutationFn: (input: Input) => answered(change(input)) });

/** Changes something of a plugin, and reads all again that is kept by keys which begin with its word, or with these. */
export function usePluginChange<Input, Output>(
  begins: string | ReadonlyArray<string>,
  change: (input: Input) => Effect.Effect<Output, Reason>,
) {
  const cache = useQueryClient();
  return useChanging(change, {
    onSuccess: () => cache.invalidateQueries({ queryKey: typeof begins === "string" ? [begins] : begins }),
  });
}
