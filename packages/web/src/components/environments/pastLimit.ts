import { Rejected } from "@loft/domain/error";
import { useStart } from "@loft/plugin/client/start";
import { showFailure } from "@loft/ui/toasts";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

const isRejected = Schema.is(Rejected);

export const WAKE = "Wake anyway";
export const CREATE = "Create anyway";

/** What is said of a refusal that a person can go past: why, and what comes of it. Nothing of any other. */
export const passable = (error: unknown): string | undefined =>
  isRejected(error) && error.reason._tag === "AtLimit" && error.reason.costs !== undefined
    ? `${error.detail}. ${error.reason.costs}.`
    : undefined;

interface Pressed {
  /** What the person is told if it fails, before the reason. */
  readonly failed: string;
  readonly again: typeof WAKE | typeof CREATE;
}

/** Wakes or creates a sandbox from where there is no room to say more, such as a menu. Past a limit, it takes a second press. */
export function useAskSandbox() {
  const start = useStart();
  return <Input extends { readonly anyway?: true }, Output>(
    run: (input: Input) => Effect.Effect<Output, Reason>,
    input: Input,
    { failed, again }: Pressed,
  ) => {
    const ask = (asked: Input): Effect.Effect<Output | undefined> =>
      // BOUNDARY: whatever it is, the person is told of it here.
      Effect.catch(run(asked), (error) =>
        Effect.sync(() => {
          const why = passable(error);
          if (why === undefined) {
            showFailure(failed, error);
          } else {
            const onAct = () => {
              start(ask({ ...asked, anyway: true }));
            };
            showFailure(failed, new Error(why), { name: again, onAct });
          }
          return undefined;
        }),
      );
    return ask(input);
  };
}
