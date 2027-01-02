import { useFork } from "@loft/plugin/client/effects";
import { DialogPresence } from "@loft/ui/dialogs";
import { useLocation, useSearch } from "@tanstack/react-router";
import * as Effect from "effect/Effect";
import { useEffectEvent } from "react";

import { PluginsModal } from "#/components/onboarding/PluginsModal.tsx";
import { begin, useBegun, useProgress } from "#/components/onboarding/progress.ts";
import { Tour } from "#/components/onboarding/Tour.tsx";
import { runTour } from "#/components/onboarding/tour.ts";
import { useIsFreshLoft } from "#/components/onboarding/useIsFreshLoft.ts";
import { useLookAround } from "#/components/onboarding/useLookAround.ts";
import { useSetupStops } from "#/components/onboarding/useSetupStops.ts";
import { THREADS_PAGE } from "#/components/phone/wayBack.ts";

/** Whether the app shows one of the pages that it begins with, and nothing over it. */
function useIsAtStart(): boolean {
  const path = useLocation({ select: ({ pathname }) => pathname });
  const { settings, projectSettings } = useSearch({ strict: false });
  return [path === "/" || path === THREADS_PAGE, settings === undefined, projectSettings === undefined].every(Boolean);
}

/** Leads through what a new Loft needs, its plugins first, and shows what is where to whoever wants to see it. */
export function Onboarding() {
  const [progress, keep] = useProgress();
  const from = useBegun();
  const isFresh = useIsFreshLoft();
  const isAtStart = useIsAtStart();
  const stops = useSetupStops();
  useLookAround();

  const isPicking = from === "plugins" || (from === undefined && progress === "new" && isFresh && isAtStart);
  const stopsNow = useEffectEvent(() => stops);
  const keepNow = useEffectEvent(keep);

  useFork(
    () =>
      from === undefined || from === "plugins" || from === "look"
        ? undefined
        : Effect.map(runTour({ stops: stopsNow, from, before: "Plugins", onStop: keepNow }), (end) => {
            if (end === "done") {
              keepNow("look");
            }
            begin(end === "before" ? "plugins" : undefined);
          }),
    [from],
  );

  return (
    <>
      <Tour />
      <DialogPresence>
        {isPicking ? (
          <PluginsModal
            onSkip={() => {
              keep("plugins");
              begin(undefined);
            }}
            onStart={() => {
              begin("models");
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
