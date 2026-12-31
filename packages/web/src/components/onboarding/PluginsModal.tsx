import { turnPlugin } from "@loft/client/plugins/plugins";
import type { PluginId, PluginInfo } from "@loft/domain/Plugin";
import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { Switch } from "@loft/ui/switch";
import { cn } from "@loft/ui/utils";
import * as Effect from "effect/Effect";
import { LaptopIcon, ServerIcon } from "lucide-react";

import {
  CORE_PLUGIN_IDS,
  groupOnboardingPlugins,
  isPluginEnabled,
  presetTargets,
} from "#/components/onboarding/pluginsCatalog.ts";
import type { PluginPreset } from "#/components/onboarding/pluginsCatalog.ts";
import { useIsLocalLoft } from "#/components/onboarding/state.ts";
import { usePlugins } from "#/plugins/plugins.ts";

interface PluginsModalProps {
  readonly onSkip: () => void;
  readonly onStartTour: () => void;
}

const enableWithNeeds = (plugin: PluginInfo, byId: ReadonlyMap<PluginId, PluginInfo>) =>
  Effect.gen(function* () {
    for (const needed of plugin.needs) {
      const dependency = byId.get(needed);
      if (dependency !== undefined && !isPluginEnabled(dependency)) {
        yield* turnPlugin(needed, true);
      }
    }
    yield* turnPlugin(plugin.id, true);
  });

const turnToPreset = (byId: ReadonlyMap<PluginId, PluginInfo>, targets: ReadonlyMap<PluginId, boolean>) =>
  Effect.gen(function* () {
    // Turn additions on first (with their dependencies), then turn off the rest.
    for (const [id, wantOn] of targets) {
      const plugin = byId.get(id);
      if (plugin !== undefined && wantOn && !isPluginEnabled(plugin)) {
        yield* enableWithNeeds(plugin, byId);
      }
    }
    for (const [id, wantOn] of targets) {
      const plugin = byId.get(id);
      if (plugin !== undefined && !wantOn && isPluginEnabled(plugin)) {
        yield* turnPlugin(id, false);
      }
    }
  });

/** Step 0 of post-login onboarding: compact modal to decide which built-in plugins stay on. */
export function PluginsModal({ onSkip, onStartTour }: PluginsModalProps) {
  const { infos = [] } = usePlugins();
  const isLocal = useIsLocalLoft();
  const groups = groupOnboardingPlugins(infos);
  const byId = new Map(infos.map((info) => [info.id, info]));

  const toggle = useChanging(({ plugin, isOn }: { readonly plugin: PluginInfo; readonly isOn: boolean }) =>
    isOn ? enableWithNeeds(plugin, byId) : turnPlugin(plugin.id, false),
  );

  const applyPreset = useChanging((preset: PluginPreset) => turnToPreset(byId, presetTargets(infos, preset, isLocal)));

  const curated = groups.flatMap(({ plugins }) => plugins);
  const enabledCount = curated.filter(isPluginEnabled).length;
  const isBusy = toggle.isPending || applyPreset.isPending;
  const applyingPreset = applyPreset.isPending ? applyPreset.variables : undefined;
  const togglingPluginId = toggle.isPending ? toggle.variables.plugin.id : undefined;

  return (
    <ViewDialog
      width="sm:max-w-xl"
      title="Choose which parts of Loft to turn on"
      description={
        <span className="flex flex-col gap-2">
          <span>
            Switches and presets take effect immediately. You can change them later in Settings → All plugins.
          </span>
          <span className="flex flex-wrap items-center gap-1.5 pt-0.5 text-xs">
            <span
              className={cn(
                "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium",
                isLocal
                  ? "border-success/30 bg-success/12 text-success-foreground"
                  : "border-info/30 bg-info/12 text-info-foreground",
              )}
            >
              {isLocal ? <LaptopIcon className="size-3" /> : <ServerIcon className="size-3" />}
              {isLocal ? "This computer (Local)" : "Remote server"}
            </span>
            <span className="rounded-full border border-border/70 bg-muted px-2 py-0.5 text-muted-foreground tabular-nums">
              {enabledCount} of {curated.length} on
            </span>
          </span>
        </span>
      }
      error={toggle.error ?? applyPreset.error}
      refusal={
        <Button variant="ghost" disabled={isBusy} onClick={onSkip}>
          Skip for now
        </Button>
      }
      actions={
        <Button disabled={isBusy} onClick={onStartTour}>
          Start guided tour
        </Button>
      }
      onClose={onSkip}
    >
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>Presets:</span>
        {(
          [
            ["recommended", isLocal ? "Recommended (Local)" : "Recommended (Remote)"],
            ["minimal", "Minimal"],
            ["full", "Full kit"],
          ] as const
        ).map(([preset, label]) => (
          <Button
            key={preset}
            size="xs"
            variant="outline"
            disabled={isBusy}
            onClick={() => {
              applyPreset.mutate(preset, { failed: SHOWN_HERE });
            }}
          >
            {applyingPreset === preset ? "Applying…" : label}
          </Button>
        ))}
      </div>

      <div className="grid gap-4">
        {groups.map(({ group, plugins }) => (
          <section key={group} aria-label={group} className="grid gap-2">
            <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">{group}</h3>
            <div className="grid gap-2 sm:grid-cols-2">
              {plugins.map((plugin) => {
                const isOn = isPluginEnabled(plugin);
                const isCore = CORE_PLUGIN_IDS.has(String(plugin.id));
                const isSwitching = togglingPluginId === plugin.id;
                return (
                  <div
                    key={plugin.id}
                    className={cn(
                      "flex items-center justify-between gap-3 rounded-lg border px-3 py-2.5 transition-colors",
                      isOn ? "border-primary/40 bg-primary/8" : "border-border/70 bg-background",
                    )}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-sm font-medium text-foreground">
                        <span className="truncate">{plugin.name}</span>
                        {isCore && (
                          <span className="rounded bg-muted px-1.5 py-0.5 text-2xs font-medium text-muted-foreground">
                            Core
                          </span>
                        )}
                      </div>
                      <p className="line-clamp-2 text-xs text-muted-foreground">{plugin.description}</p>
                    </div>
                    <Switch
                      aria-label={plugin.name}
                      checked={isOn}
                      disabled={(isCore && isOn) || isBusy || isSwitching}
                      onCheckedChange={(next) => {
                        toggle.mutate({ plugin, isOn: next }, { failed: SHOWN_HERE });
                      }}
                    />
                  </div>
                );
              })}
            </div>
          </section>
        ))}
      </div>
    </ViewDialog>
  );
}
