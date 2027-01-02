import { useModels, useProfiles, useSettings } from "@loft/client/queries/lists";
import { offeredBy } from "@loft/client/models/modelChoice";
import { modelNamed, restrictionInWords } from "@loft/domain/Restriction";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import type { SettingsThing } from "@loft/plugin/web/SettingsPage";
import { Problem } from "@loft/ui/notes";
import { OpenSource } from "@loft/ui/settingsLayout";
import { WaypointsIcon } from "lucide-react";

import { useProviderNames } from "#/components/settings/providers/providerNames.ts";
import { usePlaceSettings } from "#/components/settings/place.tsx";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";
import { BACKUPS, Failover } from "#/components/settings/agents/Failover.tsx";
import { Harnesses } from "#/components/settings/agents/Harnesses.tsx";
import { Restrictions, limitKey, restrictionKey } from "#/components/settings/agents/Restrictions.tsx";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { limitInWords } from "@loft/client/models/settingsWords";
import { useEngineNames } from "@loft/client/queries/engineNames";

const PARTS = settingsParts({
  agents: {
    title: "Harnesses",
    description: "Which harness runs which models, and how. You can choose another one in any thread.",
    words:
      "agents default engine family claude gpt gemini run on reasoning effort thinking context window size options",
  },
  restrictions: {
    title: "Restrictions",
    description:
      "What can't be used with certain models. Zones and projects can add restrictions, but can't loosen these.",
    words: "agents engine provider only never forbid models allow most limit reasoning effort context window",
  },
});

/** Which harness runs which models in a place, and what to try next. */
export function ModelRules() {
  const { settings: value, inherited, there: settings, changed: onSave, problem, kind } = usePlaceSettings();
  const models = useModels();
  const names = useProviderNames();
  const { profiles } = offeredBy({ models, profiles: useProfiles() }, settings);
  const openSource = useOpenSource(harnessesPage.name);
  return (
    <OpenSource value={openSource}>
      {kind !== "project" && <Problem error={problem} />}
      <Failover profiles={profiles} />
      <Harnesses part={PARTS.agents} models={models} providers={names} />
      <Restrictions
        part={PARTS.restrictions}
        models={models}
        providers={names}
        own={value}
        inherited={inherited}
        onSave={(said) => onSave(withSaid(value, said))}
      />
    </OpenSource>
  );
}

/** Only what is shown. */
function useListed(): ReadonlyArray<SettingsThing> {
  const { restrictions = [], limits = [], ...said } = useSettings();
  const models = useModels();
  const engine = useEngineNames();
  const names = { engine, model: modelNamed(models) };
  return [
    ...Object.values(BACKUPS),
    ...(models.length > 0 || said.engines !== undefined || said.modelSettings !== undefined ? [PARTS.agents] : []),
    ...(models.length > 0 || restrictions.length + limits.length > 0 ? [PARTS.restrictions] : []),
  ]
    .map(({ id, title, words = "" }): SettingsThing => ({ key: id, title, words }))
    .concat(
      restrictions.map((one, index) => ({
        key: restrictionKey(index),
        title: restrictionInWords(one, names),
        detail: PARTS.restrictions.title,
      })),
      limits.map((one, index) => ({
        key: limitKey(index),
        title: limitInWords(one, names),
        detail: PARTS.restrictions.title,
      })),
    );
}

export const harnessesPage: OwnPage = {
  name: "harnesses",
  title: "Harnesses",
  icon: WaypointsIcon,
  words: "agents harness engine default restrictions which model runs",
  Things: thingsOf(useListed, (listed) => listed),
  isByPlace: true,
  body: ModelRules,
};
