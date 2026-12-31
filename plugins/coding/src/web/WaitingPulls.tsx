import { useIsAway } from "@loft/plugin/client/known";
import type { WaitingCount } from "@loft/plugin/web/Tab";
import type { ComponentProps } from "react";

import { useMine } from "../client/coding.ts";
import { waitingAmong } from "../client/mine.ts";
import { useOnAccounts } from "./useOnAccounts.ts";

/** How many pull requests wait for the person's review, in the row that leads to them. */
export function WaitingPulls({ children }: ComponentProps<WaitingCount>) {
  const isAway = useIsAway();
  const { data } = useMine();
  const waiting = waitingAmong(useOnAccounts(data?.accounts ?? []));
  return children(isAway ? undefined : waiting);
}
