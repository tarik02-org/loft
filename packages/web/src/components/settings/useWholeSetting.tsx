import { USUAL_PANELS } from "@loft/client/tabs/panelSettings";
import { USUAL_ARRANGEMENT } from "@loft/domain/Glance";
import type { Settings } from "@loft/domain/Settings";
import { changedBy } from "@loft/domain/SettingsChange";
import { partId } from "@loft/domain/SettingsPart";
import { fromOrReset, OpenSource, SectionSource } from "@loft/ui/settingsLayout";

import { usePlaceSettings } from "#/components/settings/place.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";

const PAGES = { view: "view", glance: "appearance", panels: "panels" } as const;

/** A whole layout is inherited and reset as one. Each page locks only the controls that belong to it. */
export function useWholeSetting<Key extends keyof typeof PAGES>(key: Key, title: string) {
  const { settings, inherited, local, kind, change, problem } = usePlaceSettings();
  const open = useOpenSource(PAGES[key]);
  const from = inherited[key]?.source;
  const value = {
    view: settings.view ?? inherited.view?.value ?? {},
    glance: settings.glance ?? inherited.glance?.value ?? USUAL_ARRANGEMENT,
    panels: settings.panels ?? inherited.panels?.value ?? USUAL_PANELS,
  }[key];
  const say = (next?: Settings[Key]) => change(changedBy(settings, { [key]: next ?? null }));

  return {
    kind,
    problem,
    value,
    from,
    say,
    isOwn: settings[key] !== undefined,
    isChanged: local[key] !== undefined,
    canOmitDefault: kind === "global" && from === undefined,
    action: (
      <OpenSource value={(source) => open(source, key === "glance" ? partId(key) : undefined)}>
        <SectionSource title={title} {...fromOrReset(local[key], from, () => say())} />
      </OpenSource>
    ),
  };
}
