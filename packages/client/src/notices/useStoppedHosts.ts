import { nameOf } from "@loft/domain/Equipment";
import type * as Project from "@loft/domain/Project";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";
import type * as Thread from "@loft/domain/Thread";

import type { Notice } from "#/notices/notice.ts";
import { useUntrusted } from "#/queries/environments.ts";
import { useEquipment } from "#/queries/lists.ts";
import { useAttached } from "#/queries/together.ts";

interface StoppedHost {
  readonly name: string;
  readonly notice: Notice;
  /** Set for what a plugin has: where that is. */
  readonly place: SettingsPlace | undefined;
}

const stoppedHost = (name: string, place?: SettingsPlace): StoppedHost => ({
  name,
  place,
  notice: {
    kind: "host",
    id: `trust ${name}`,
    tone: "warning",
    title: `${name}: host key not trusted yet`,
    role: "status",
  },
});

/** Hosts that the agent could not reach in its last turn, as nobody has trusted their keys, and still has not. */
export function useStoppedHosts(
  { environmentIds }: Pick<Project.Project, "environmentIds">,
  turns: ReadonlyArray<Thread.Turn>,
): ReadonlyArray<StoppedHost> {
  const stopped = new Set(
    turns
      .at(-1)
      ?.items.flatMap(({ content }) =>
        (content._tag === "ToolResult" || content._tag === "Outcome") && content.untrusted !== undefined
          ? [content.untrusted]
          : [],
      ),
  );
  const names = useUntrusted(useAttached(environmentIds).filter(({ name }) => stopped.has(name)));
  const equipment = useEquipment().filter(({ ref, isUntrusted }) => isUntrusted === true && stopped.has(ref));
  return [
    ...names.map((name) => stoppedHost(name)),
    ...equipment.map(({ ref, place }) => stoppedHost(nameOf(ref), place)),
  ];
}
