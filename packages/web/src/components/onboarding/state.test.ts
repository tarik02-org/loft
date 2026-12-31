import type { PluginInfo } from "@loft/domain/Plugin";
import { PluginId } from "@loft/domain/Plugin";
import { describe, expect, it } from "vite-plus/test";

import { groupOnboardingPlugins, presetTargets } from "#/components/onboarding/pluginsCatalog.ts";

const plugin = (id: string, name: string, state: PluginInfo["state"] = { _tag: "Running" }): PluginInfo => ({
  id: PluginId.make(id),
  name,
  description: `${name} description`,
  leaves: null,
  needs: [],
  state,
  problems: [],
  isByPlace: false,
  tools: [],
  actions: [],
});

const SAMPLE: ReadonlyArray<PluginInfo> = [
  plugin("pi", "Pi"),
  plugin("claude", "Claude Agent"),
  plugin("github", "GitHub"),
  plugin("microsandbox", "microsandbox", { _tag: "Off" }),
  plugin("ssh", "SSH", { _tag: "Off" }),
  plugin("telegram", "Telegram", { _tag: "Off" }),
  plugin("crafts", "Crafts"),
  // Internal plumbing plugin should stay out of Step 0.
  plugin("titles", "Titles"),
];

describe("onboarding plugin grouping and presets", () => {
  it("groups user-facing plugins and omits internal ones", () => {
    const groups = groupOnboardingPlugins(SAMPLE);
    expect(groups.map(({ group }) => group)).toEqual(["Harnesses", "Coding & Tools", "Chats & Extras"]);
    const allIds = groups.flatMap(({ plugins }) => plugins.map(({ id }) => String(id)));
    expect(allIds).toContain("pi");
    expect(allIds).toContain("github");
    expect(allIds).not.toContain("titles");
  });

  it("adapts recommended preset for local vs remote and keeps Pi core enabled", () => {
    const local = presetTargets(SAMPLE, "recommended", true);
    expect(local.get(PluginId.make("pi"))).toBe(true);
    expect(local.get(PluginId.make("github"))).toBe(true);
    expect(local.get(PluginId.make("microsandbox"))).toBe(false);
    expect(local.get(PluginId.make("ssh"))).toBe(false);

    const remote = presetTargets(SAMPLE, "recommended", false);
    expect(remote.get(PluginId.make("microsandbox"))).toBe(true);
    expect(remote.get(PluginId.make("ssh"))).toBe(true);

    const minimal = presetTargets(SAMPLE, "minimal", false);
    expect(minimal.get(PluginId.make("pi"))).toBe(true);
    expect(minimal.get(PluginId.make("crafts"))).toBe(true);
    expect(minimal.get(PluginId.make("github"))).toBe(false);
  });
});
