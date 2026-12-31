import type { PluginId, PluginInfo } from "@loft/domain/Plugin";

export type PluginGroupName = "Harnesses" | "Coding & Tools" | "Chats & Extras";

const PLUGIN_GROUPS: ReadonlyArray<{ readonly group: PluginGroupName; readonly ids: ReadonlyArray<string> }> = [
  { group: "Harnesses", ids: ["pi", "claude", "opencode", "antigravity"] },
  {
    group: "Coding & Tools",
    ids: ["github", "gitlab", "atlassian", "aperture", "microsandbox", "ssh", "portal", "crafts"],
  },
  { group: "Chats & Extras", ids: ["telegram", "slack", "bitwarden", "automation", "ntfy", "openai-images"] },
];

export const HARNESS_IDS = new Set(["claude", "opencode", "antigravity"]);

export const CORE_PLUGIN_IDS = new Set(["pi"]);

export interface GroupedPlugins {
  readonly group: PluginGroupName;
  readonly plugins: ReadonlyArray<PluginInfo>;
}

/** Curated user-facing plugins present on this server, grouped for Step 0. */
export const groupOnboardingPlugins = (infos: ReadonlyArray<PluginInfo>): ReadonlyArray<GroupedPlugins> => {
  const byId = new Map(infos.map((info) => [String(info.id), info]));
  return PLUGIN_GROUPS.map(({ group, ids }) => ({
    group,
    plugins: ids.flatMap((id) => {
      const found = byId.get(id);
      return found === undefined ? [] : [found];
    }),
  })).filter(({ plugins }) => plugins.length > 0);
};

export type PluginPreset = "recommended" | "minimal" | "full";

/** Which of the curated plugins a preset turns on, adapted for Local vs Remote. */
export const presetTargets = (
  infos: ReadonlyArray<PluginInfo>,
  preset: PluginPreset,
  isLocal: boolean,
): ReadonlyMap<PluginId, boolean> => {
  const curated = groupOnboardingPlugins(infos).flatMap(({ plugins }) => plugins);
  const recommendedOn = new Set([
    "pi",
    "claude",
    "github",
    "aperture",
    "crafts",
    ...(isLocal ? [] : ["microsandbox", "ssh"]),
  ]);
  const minimalOn = new Set(["pi", "crafts"]);
  const targets = new Map<PluginId, boolean>();
  for (const plugin of curated) {
    if (CORE_PLUGIN_IDS.has(String(plugin.id))) {
      targets.set(plugin.id, true);
      continue;
    }
    if (preset === "full") {
      targets.set(plugin.id, true);
    } else if (preset === "minimal") {
      targets.set(plugin.id, minimalOn.has(String(plugin.id)));
    } else {
      targets.set(plugin.id, recommendedOn.has(String(plugin.id)));
    }
  }
  return targets;
};

export const isPluginEnabled = (info: PluginInfo): boolean => info.state._tag !== "Off";
