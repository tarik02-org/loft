import { useHold } from "@loft/client/queries/requests";
import { hasActedWithin, onActing } from "@loft/client/waking/acting";
import type { Request } from "@loft/domain/Request";
import { UNSAID } from "@loft/plugin/client/change";
import { useEffect } from "react";

import { useInFront } from "#/dock/panel.ts";

/** The server takes somebody for there for a minute, so this is enough. */
const TELL_EVERY = 20_000;

/** Has the agent not go on while somebody does something in the page that shows its request. */
export function useHolding({ id, goesOnAt, answer }: Request): void {
  const isInFront = useInFront();
  const { mutate: hold } = useHold();
  const isCounting = isInFront && answer === null && goesOnAt !== undefined;
  useEffect(() => {
    if (!isCounting) {
      return undefined;
    }
    let toldAt = 0;
    const look = () => {
      const now = Date.now();
      if (document.visibilityState === "visible" && hasActedWithin(TELL_EVERY) && now - toldAt >= TELL_EVERY) {
        toldAt = now;
        hold(id, { failed: UNSAID });
      }
    };
    look();
    return onActing(look);
  }, [id, isCounting, hold]);
}
