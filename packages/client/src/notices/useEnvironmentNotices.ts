import type * as Machine from "@loft/domain/Machine";
import type * as Project from "@loft/domain/Project";
import { SHOWN_HERE } from "@loft/plugin/client/change";

import { computerState, describeComputer } from "#/equipment/computers.ts";
import { describeMachine, endsSoon, machineState } from "#/equipment/machines.ts";
import type { Notice } from "#/notices/notice.ts";
import { usePauseComputer } from "#/queries/computers.ts";
import { useAttached } from "#/queries/together.ts";

interface EnvironmentNotice {
  readonly notice: Notice;
  readonly name: string;
  /** Set for one that Loft made, which has a menu of what can be done to it. */
  readonly machine?: Machine.Machine;
}

/**
 * Environments that somebody has to see to. Of people's own computers: away, paused or in trouble. Of those that
 * Loft made: in trouble, gone, or about to be deleted, and on a phone also on their way, as nothing under the field says
 * that there. One that sleeps is none of these, as the agent wakes it.
 */
export function useEnvironmentNotices(
  { environmentIds }: Pick<Project.Project, "environmentIds">,
  { isPhone, now }: { readonly isPhone: boolean; readonly now: number },
): ReadonlyArray<EnvironmentNotice> {
  const say = usePauseComputer();
  return useAttached(environmentIds).flatMap(({ id, name, machine, computer }): ReadonlyArray<EnvironmentNotice> => {
    const about = { id: `environment ${id}` };
    if (computer !== undefined) {
      const detail = describeComputer(computer);
      const canResume = computer.state === "Connected" && computer.paused === "loft";
      return detail === undefined
        ? []
        : [
            {
              name,
              notice: {
                ...about,
                kind: "computer",
                tone: "warning",
                title: `${name}: ${computerState(computer, now).word.toLowerCase()}`,
                detail: (say.variables?.environmentId === id ? say.error?.message : undefined) ?? detail,
                acts: canResume
                  ? [
                      {
                        label: "Resume",
                        look: "first",
                        isOff: say.isPending,
                        run: () => {
                          say.mutate({ environmentId: id, word: "resume" }, { failed: SHOWN_HERE });
                        },
                      },
                    ]
                  : [],
              },
            },
          ];
    }
    if (machine === undefined) {
      return [];
    }
    const { word, tone } = machineState(machine);
    const isEnding = endsSoon(machine, now);
    const isOnItsWay = tone === "moving" && !isEnding;
    if (!isEnding && tone !== "trouble" && tone !== "away" && !(isPhone && isOnItsWay)) {
      return [];
    }
    const detail = describeMachine(machine, now);
    return [
      {
        name,
        machine,
        notice: {
          ...about,
          kind: "machine",
          tone: isOnItsWay ? "plain" : "warning",
          title: `${name}: ${(isEnding ? "Deleted soon" : word).toLowerCase()}`,
          detail: detail === "" ? undefined : detail,
          isQuoted: machine.problem !== null,
        },
      },
    ];
  });
}
