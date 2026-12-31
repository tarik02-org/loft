import type { Teller } from "@loft/plugin/host/Teller";
import { showFailure } from "@loft/ui/toasts";
import * as Effect from "effect/Effect";

import { TOASTS } from "#/message/telling.ts";

/** By toasts, over all of the page. */
export const makeTeller = (): Teller["Service"] => {
  const failures = new Map<string, () => void>();
  const again = (what: string) =>
    Effect.sync(() => {
      failures.get(what)?.();
      failures.delete(what);
    });
  return {
    again,
    done: (says, action) =>
      Effect.sync(() => {
        TOASTS.done(says, action);
      }),
    failed: (what, why) =>
      Effect.andThen(
        again(what),
        Effect.sync(() => {
          failures.set(what, showFailure(what, why));
        }),
      ),
  };
};
