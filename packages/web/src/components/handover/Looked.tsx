import { LookedAmong } from "#/components/handover/looks.tsx";
import type { LookedProps } from "#/components/handover/looks.tsx";
import { usePlugins } from "#/plugins/plugins.ts";

/** `LookedAmong` those of the plugins that run. */
export function Looked(props: LookedProps) {
  const { contributed } = usePlugins();
  return <LookedAmong {...props} contributed={contributed} />;
}
