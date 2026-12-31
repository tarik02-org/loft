import { usePlugins } from "#/plugins/plugins.ts";
import { lookedOf } from "@loft/plugin/host/contributed";
import { PluginBoundary } from "#/components/plugins/PluginBoundary.tsx";
import type { SettingsPlace } from "@loft/domain/SettingsPlace";

/** The dialog of the plugin that has something with a host key, in which a person looks at that. */
export function useTrustOf({ page, row }: SettingsPlace) {
  const { contributed } = usePlugins();
  const look = lookedOf(contributed, "equipment").find(({ plugin }) => plugin === page);
  const Trust = look?.thing.Trust;
  return look === undefined || Trust === undefined || row === null
    ? undefined
    : (onClose: () => void) => (
        <PluginBoundary plugin={look.plugin}>
          <Trust row={row} onClose={onClose} />
        </PluginBoundary>
      );
}
