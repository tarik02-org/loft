import { tryConnecting } from "@loft/client/connection/client";
import { useAwayKind, useIsAway } from "@loft/client/connection/connection";
import { Trouble } from "@loft/ui/Trouble";
import { Waiting } from "@loft/ui/Waiting";
import { useEffect } from "react";
import type { ReactNode } from "react";

import { endPlan, isPlanUp } from "#/start/endPlan.ts";

export const TRY_AGAIN = [{ name: "Try again", onAct: tryConnecting }];

/** For what stands in the place of the app, and is said over none of its lines. */
function WithoutPlan({ children }: { readonly children: ReactNode }) {
  useEffect(endPlan, []);
  return children;
}

/** The page until there is a server to ask. It goes on by itself as soon as there is one. */
export function Connecting({ hasFailed = false }: { readonly hasFailed?: boolean }) {
  const isAway = useIsAway();
  const kind = useAwayKind();
  return hasFailed || isAway ? (
    <WithoutPlan>
      <Trouble isPage kind={kind} actions={TRY_AGAIN} />
    </WithoutPlan>
  ) : (
    !isPlanUp() && <Waiting isPage>Connecting to the server…</Waiting>
  );
}
