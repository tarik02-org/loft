import { Trouble, TroubleNote } from "@loft/ui/Trouble";

import { useAwayKind, useIsAway } from "@loft/client/connection/connection";
import { useIsPhone } from "@loft/ui/useIsPhone";

import { TRY_AGAIN } from "#/components/frame/Connecting.tsx";
import { putAwayOutdated, useIsOutdated } from "#/connection/upgrade.ts";

/** What `Connecting` says, over the app that was open before the server went away: what is on the page stays, with all that is written. */
export function AwayNote() {
  const isAway = useIsAway();
  const kind = useAwayKind();
  const isPhone = useIsPhone();
  return isAway && <TroubleNote kind={kind} actions={TRY_AGAIN} isStrip={isPhone} />;
}

/** In the place of what was never read on this device. That there is no connection is said over it. */
export const NotReadYet = ({ what }: { readonly what: "project" | "thread" }) => (
  <Trouble kind={useAwayKind()} says={`This ${what} can't be shown while offline`} />
);

/** In the place of each list on a page that does not come. The page says it once, below what is there: `NothingComes`. */
export const NOTHING_HERE = <span hidden data-nothing-here="" />;

/** The last thing on a page made of parts. It has all the room that they leave, which is the whole page if none came. */
export const NothingComes = () => (
  // The page has more room below than above, which is none of the view's: it would not be in the middle.
  <div className="hidden shrink-0 grow flex-col max-md:-mb-9 md:-mb-7 [:has([data-nothing-here])>&]:flex">
    <Trouble kind={useAwayKind()} says="This can't be shown while offline" />
  </div>
);

const RELOAD = [{ name: "Reload", onAct: () => window.location.reload() }];

/** The server has requests that this page does not know, or others than it. What is on the page goes on as far as it can. */
export function UpdatedNote() {
  const isOutdated = useIsOutdated();
  const isAway = useIsAway();
  return (
    isOutdated &&
    !isAway && <TroubleNote kind="outdated" says="Loft was updated" actions={RELOAD} onPutAway={putAwayOutdated} />
  );
}
