import { useLeave } from "@loft/ui/unsaved";
import { isConnections, THREADS_PAGE } from "#/components/phone/wayBack.ts";
import { useIsPhone } from "@loft/ui/useIsPhone";
import { usePreference } from "@loft/plugin/client/view";
import { DialogPresence } from "@loft/ui/dialogs";
import { useLocation, useNavigate, useSearch } from "@tanstack/react-router";
import { useState } from "react";
import type { ReactNode } from "react";

import { toSettings, useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { PluginsModal } from "#/components/onboarding/PluginsModal.tsx";
import { SpotlightTour } from "#/components/onboarding/SpotlightTour.tsx";
import {
  PASSKEYS_ROW,
  Progress,
  Resume,
  ComposerTour,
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
  const { settings, projectSettings, section } = useSearch({ strict: false });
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
  const inConnections = active === "coding" || active === "chats";
  const inSettings = !inConnections && active !== "environments" && active !== "composer";
  const here = inSettings
    ? settings === active
    : inConnections
      ? isConnections(path) && section === active
      : path === (active === "environments" ? "/environments" : "/");
  const [seen, setSeen] = useState<Progress>();
  const phone = useIsPhone();
  if (active !== undefined && active !== "plugins") {
    if (step === undefined || (!here && seen === active) || saved === "done") {
      setActive(undefined);
    } else if (here && seen !== active) {
      setSeen(active);
    }
  }
  const onPhone = phone && active === "composer";
  const leave = useLeave();
  const go = (next: Progress) => {
    if (next === "done") {
      save("done");
      setActive(undefined);
      return;
    }
    leave(() => {
      setSeen(undefined);
      save(next);
      setActive(next);
      if (next === "new") {
        return;
      }
      if (next === "plugins" || next === "composer" || next === "environments") {
        void navigate({
          to: next === "environments" ? "/environments" : next === "composer" ? "/" : ".",
          search: (search) => ({ ...search, ...toSettings(undefined) }),
        });
      } else {
        openSettings(next, next === "security" ? PASSKEYS_ROW : undefined);
      }
    });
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
        <ComposerTour
          value={
            active === "composer" && here
              ? {
                  phone: onPhone ? tour : null,
                  finish: () => {
                    save("done");
                  },
                }
              : undefined
          }
        >
          {children}
        </ComposerTour>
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
