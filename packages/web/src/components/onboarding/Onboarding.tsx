import { THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { useThreads } from "@loft/client/queries/lists";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { usePreference } from "@loft/plugin/client/view";
import { DialogPresence } from "@loft/ui/dialogs";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import type { ReactNode } from "react";

import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { PluginsModal } from "#/components/onboarding/PluginsModal.tsx";
import { SpotlightTour } from "#/components/onboarding/SpotlightTour.tsx";
import {
  Progress,
  Resume,
  PhoneTour,
  SettingsTour,
  useIsFreshLoft,
  useOnboardingSteps,
} from "#/components/onboarding/state.ts";

/** A second tab or a reload gets a way back, not an overlay on an unrelated page. */
export function Onboarding({ children }: { readonly children: ReactNode }) {
  const [saved, save] = usePreference<Progress>("onboarding/tour", Progress, "new");
  const [active, setActive] = useState<Progress>();
  const fresh = useIsFreshLoft();
  const steps = useOnboardingSteps();
  const path = useLocation({ select: (location) => location.pathname });
  const { settings, projectSettings } = useSearch({ from: "__root__" });
  const navigate = useNavigate();
  const openSettings = useOpenSettings();
  const showPicker =
    active === "plugins" ||
    (saved === "new" &&
      fresh &&
      (path === "/" || path === THREADS_PAGE) &&
      settings === undefined &&
      projectSettings === undefined);
  const index = steps.findIndex((step) => step.id === active);
  const step = steps[index];
  const inSettings = active !== "environments" && active !== "composer";
  const here = inSettings ? settings === active : path === (active === "environments" ? "/environments" : "/");
  const [seen, setSeen] = useState<Progress>();
  const phone = useIsPhone();
  const threads = useThreads();
  const finished = active === "composer" && seen === active && threads.length > 0;
  useEffect(() => {
    if (finished) {
      save("done");
    }
  }, [finished, save]);
  if (active !== undefined && active !== "plugins") {
    if (step === undefined || (!here && seen === active) || saved === "done") {
      setActive(undefined);
    } else if (here && seen !== active) {
      setSeen(active);
    }
  }
  const onPhone = phone && active === "composer";
  const go = (next: Progress) => {
    setSeen(undefined);
    save(next);
    setActive(next === "done" ? undefined : next);
    if (next === "done" || next === "new") {
      return;
    }
    if (next === "plugins" || next === "composer" || next === "environments") {
      void navigate({
        to: next === "environments" ? "/environments" : next === "composer" ? "/" : ".",
        search: (search) => ({ ...search, ...toSettings(undefined) }),
      });
    } else {
      openSettings(next, next === "security" ? "passkeys" : undefined);
    }
  };
  const skip = () => {
    setActive(undefined);
    if (showPicker) {
      save("plugins");
    }
    if (settings !== undefined) {
      void navigate({ to: ".", search: (search) => ({ ...search, ...toSettings(undefined) }), replace: true });
    }
  };
  const resumeStep = steps.find((one) => one.id === saved) ?? steps[0];
  const resume =
    active === undefined && saved !== "new" && saved !== "done"
      ? {
          label: saved === "plugins" ? "Plugins" : (resumeStep?.label ?? "Models"),
          start: () => {
            go(saved === "plugins" ? saved : (resumeStep?.id ?? "models"));
          },
          dismiss: () => {
            save("done");
          },
        }
      : undefined;
  const tour =
    step !== undefined && here ? (
      <SpotlightTour
        step={step}
        index={index}
        total={steps.length}
        inSettings={inSettings}
        onBack={() => {
          go(steps[index - 1]?.id ?? "plugins");
        }}
        onNext={() => {
          go(steps[index + 1]?.id ?? "done");
        }}
        onSkip={skip}
      />
    ) : null;
  return (
    <Resume value={resume}>
      <SettingsTour value={inSettings ? tour : null}>
        <PhoneTour value={onPhone ? tour : null}>{children}</PhoneTour>
      </SettingsTour>
      <DialogPresence>
        {showPicker ? (
          <PluginsModal
            onSkip={skip}
            onStartTour={() => {
              go("models");
            }}
          />
        ) : undefined}
      </DialogPresence>
      {!inSettings && !onPhone && tour}
    </Resume>
  );
}
