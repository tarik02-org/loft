import { useEquipment, useMcpServers } from "@loft/client/queries/lists";
import { useMcpStatuses } from "@loft/client/queries/mcpServers";
import { usePluginInfos } from "@loft/client/plugins/plugins";
import type { ToolSet } from "@loft/client/settings/lines";
import { MCP, nameOf } from "@loft/domain/Equipment";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";

/** The servers and plugins whose tools agents get. With `asks` the servers are asked which they have. */
export function useToolSets(asks: boolean): ReadonlyArray<ToolSet> {
  const servers = useMcpServers();
  const { isOff } = useTurnedOff(MCP);
  const statuses = useMcpStatuses(
    servers.map(({ name }) => name),
    (name) => asks && !isOff(name),
  );
  const plugins = usePluginInfos() ?? [];
  const equipment = useEquipment();
  return [
    ...servers.map(({ name, title }, index) => ({
      set: name,
      title,
      isServer: true,
      tools: (statuses[index]?.data?.about?.tools ?? []).map((tool) => tool.name),
    })),
    ...plugins.flatMap(({ id, name: title, tools }) =>
      tools.map((one) => {
        const own = equipment.filter(({ place }) => place.page === id);
        return {
          set: one.set,
          title,
          isServer: false,
          tools: one.tools.map(({ name }) => name),
          byInstance: {
            tools: one.tools.filter(({ isForInstances }) => isForInstances === true).map(({ name }) => name),
            groups: [...new Set(own.flatMap(({ group }) => group?.name ?? []))].toSorted(),
            names: own.map(({ ref }) => nameOf(ref)),
          },
        };
      }),
    ),
  ];
}
