import type * as Machine from "@loft/domain/Machine";
import type * as Project from "@loft/domain/Project";
import { carrying } from "@loft/plugin/kit/carried";
import { GlanceRow, GlanceRows } from "@loft/ui/glance";
import { useNow } from "@loft/ui/useNow";
import { cn } from "@loft/ui/utils";
import { ServerIcon, UnplugIcon } from "lucide-react";

import { useSleepTimes } from "@loft/client/queries/machines";
import { useAttached } from "@loft/client/queries/together";
import { EnvironmentMenu } from "#/components/environments/EnvironmentMenu.tsx";
import { StateIcon } from "#/components/environments/EnvironmentState.tsx";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { describeMachine, endsSoon, machineState } from "@loft/client/equipment/machines";
import { useState } from "react";

/** The environments of the project. */
export function WorksOn({ project }: { readonly project: Project.Project }) {
  const attached = useAttached(project.environmentIds);
  const openSettings = useOpenSettings();
  const rows = attached.map(({ id, name, machine, isTurnedOff }) =>
    machine === undefined ? (
      <GlanceRow
        key={id}
        icon={isTurnedOff ? <UnplugIcon aria-hidden /> : <ServerIcon aria-hidden />}
        detail={isTurnedOff ? "Turned off" : undefined}
        onCarry={carrying({ kind: "environment", id, label: name })}
        onClick={() => {
          openSettings("environments", id);
        }}
      >
        {name}
      </GlanceRow>
    ) : (
      <MadeEnvironment key={id} name={name} machine={machine} />
    ),
  );
  return <GlanceRows rows={rows} of="environments" />;
}

function MadeEnvironment({ name, machine }: { readonly name: string; readonly machine: Machine.Machine }) {
  const now = useNow();
  const { word, tone } = machineState(machine);
  const isEnding = endsSoon(machine, now);
  const [isOpen, setIsOpen] = useState(false);
  const [hasTip, setHasTip] = useState(false);
  useSleepTimes(hasTip);
  const showTip = () => {
    setHasTip(true);
  };
  const hideTip = () => {
    setHasTip(false);
  };
  return (
    <EnvironmentMenu
      machine={machine}
      open={isOpen}
      // By itself it opens as the button goes down, which may also begin a drag.
      onOpenChange={(open) => {
        if (!open) {
          setIsOpen(false);
        }
      }}
      render={
        <GlanceRow
          onCarry={carrying({ kind: "environment", id: machine.environmentId, label: name })}
          onClick={() => {
            setIsOpen(true);
          }}
          onPointerEnter={showTip}
          onPointerLeave={hideTip}
          onFocus={showTip}
          onBlur={hideTip}
          icon={<StateIcon machine={machine} />}
          tip={describeMachine(machine, now)}
          detail={
            <span className={cn((tone === "trouble" || isEnding) && "text-warning-foreground")}>
              {isEnding ? "Deleted soon" : word}
            </span>
          }
        />
      }
    >
      {name}
    </EnvironmentMenu>
  );
}
