import { Button } from "@loft/ui/button";
import { Spotlight } from "@loft/ui/Spotlight";
import { useLeave } from "@loft/ui/unsaved";
import { useStore } from "zustand";

import { shownNow } from "#/components/onboarding/tour.ts";

/**
 * Draws the stop that a tour is at. For a target in the settings they have one of their own, as nothing outside of them can
 * be pressed: on the way there and back it is the one of the page.
 */
export function Tour({ isInSettings = false }: { readonly isInSettings?: boolean }) {
  const shown = useStore(shownNow, (now) => now.shown);
  const leavePage = useLeave();
  if (shown === undefined || (shown.stop.isInSettings === true && shown.target !== undefined) !== isInSettings) {
    return null;
  }

  const { stop, place, count, back, target, drawnAt, answer } = shown;
  const { Picture } = stop;
  const go = (way: "back" | "next") => () => {
    leavePage(() => {
      answer(way);
    });
  };
  const leave = () => {
    answer("leave");
  };
  return (
    <Spotlight
      target={target}
      place={drawnAt}
      title={stop.title}
      side={stop.side}
      leavesFocus={stop.leavesFocus === true}
      head={
        <>
          <span className="tabular-nums">
            Step {place + 1} of {count}
            {stop.isOptional === true && " · Optional"}
          </span>
          <Button size="xs" variant="ghost" onClick={leave}>
            Skip tour
          </Button>
        </>
      }
      actions={
        <>
          {back !== undefined && (
            <Button size="xs" variant="ghost" onClick={go("back")}>
              {back}
            </Button>
          )}
          <Button size="xs" className="ms-auto" onClick={go("next")}>
            {place === count - 1 ? "Done" : "Next"}
          </Button>
        </>
      }
      onLeave={leave}
    >
      {stop.body}
      {Picture !== undefined && <Picture />}
    </Spotlight>
  );
}
