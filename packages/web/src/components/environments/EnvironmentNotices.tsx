import type * as Project from "@loft/domain/Project";

import { useAttached } from "@loft/client/queries/together";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { EnvironmentMenu } from "#/components/environments/EnvironmentMenu.tsx";
import { StateIcon } from "#/components/environments/EnvironmentState.tsx";
import { describeMachine, endsSoon, machineState } from "@loft/client/equipment/machines";
import { useNow } from "@loft/ui/useNow";

/**
 * Under the message field: environments that Loft made and that are on their way. Those that somebody has to see to have
 * a banner above it, and how the others are is among the thread's details.
 */
export function EnvironmentNotices({ environmentIds }: Pick<Project.Project, "environmentIds">) {
  const now = useNow();
  const mine = useAttached(environmentIds).flatMap(({ name, machine }) =>
    machine === undefined ? [] : [{ name, machine }],
  );
  return mine.map(({ name, machine }) => {
    const { word, tone } = machineState(machine);
    if (tone !== "moving" || endsSoon(machine, now)) {
      return null;
    }
    return (
      <EnvironmentMenu
        key={machine.environmentId}
        machine={machine}
        render={
          <ComposerControl
            size="xs"
            aria-label={`${name}: ${word}`}
            title={`${name}: ${describeMachine(machine, now)}`}
            className="max-w-64"
          />
        }
      >
        <StateIcon machine={machine} />
        <span className="truncate">{mine.length === 1 ? word : `${name}: ${word.toLowerCase()}`}</span>
      </EnvironmentMenu>
    );
  });
}
