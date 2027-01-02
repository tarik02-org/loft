import type { Profile, ProfileId } from "@loft/domain/Profile";
import * as Settings from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { NumberSetting } from "@loft/ui/NumberSetting";
import { fromOrReset, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";

import { usePlaceSettings } from "#/components/settings/place.tsx";
import { BackupProfiles } from "./BackupProfiles.tsx";

export const BACKUPS = settingsParts({
  failover: {
    title: "Automatic failover",
    description:
      "If a model can't answer, threads wait for a short limit. Otherwise they try the rest of their profile, then these backups in order.",
    words: "backup fallback outage rate limit quota wait reset",
  },
  backupProfiles: { title: "Backup profiles", words: "fallback order" },
  allowHarnessSwitch: {
    title: "Allow a different harness",
    description: "Hand off the thread if a backup needs another harness.",
  },
  waitMinutes: {
    title: "Wait for a limit, up to minutes",
    description: "If it takes longer, a backup takes over. 0 means never wait if there's a backup.",
  },
  switchAfterWait: {
    title: "Switch after waiting",
    description: "Use a backup if the model still can't answer. Otherwise the thread waits again.",
  },
  maxFailoversPerTurn: { title: "Maximum switches per turn", description: "0 means never." },
  delaySeconds: {
    title: "Delay before switching, seconds",
    description: "Time to choose something else once a backup is to take over. 0 means switch immediately.",
  },
});

interface FailoverProps {
  readonly profiles: ReadonlyArray<Profile>;
}

export function Failover({ profiles }: FailoverProps) {
  const {
    settings,
    local,
    inherited: { failover, failoverFrom },
    change,
    changed,
  } = usePlaceSettings();
  const own = settings.failover ?? {};
  const onChange = (next: Settings.Failover) => change(withSaid(settings, { failover: next }));
  const onSave = (next: Settings.Failover) => changed(withSaid(settings, { failover: next }));
  const order = own.profiles ?? failover.profiles;
  const names = new Map(profiles.map(({ id, name }) => [id, name]));
  const nameOf = (id: ProfileId) => names.get(id) ?? "Unavailable profile";

  return (
    <SettingsSection {...BACKUPS.failover}>
      <SettingsRow
        {...BACKUPS.backupProfiles}
        says={order.map(nameOf)}
        {...fromOrReset(local.failover?.profiles, failoverFrom.profiles?.source, () => {
          onChange(withSaid(own, { profiles: undefined }));
        })}
        description={profiles.length === 0 ? "Add a profile before choosing a backup." : undefined}
        control={
          (profiles.length > 0 || order.length > 0) && (
            <BackupProfiles
              profiles={profiles}
              order={order}
              nameOf={nameOf}
              onChange={(next) => onChange({ ...own, profiles: next })}
            />
          )
        }
      />
      <SettingsRow
        {...BACKUPS.allowHarnessSwitch}
        {...fromOrReset(local.failover?.allowHarnessSwitch, failoverFrom.allowHarnessSwitch?.source, () => {
          onChange(withSaid(own, { allowHarnessSwitch: undefined }));
        })}
        control={
          <Switch
            aria-label={BACKUPS.allowHarnessSwitch.title}
            checked={own.allowHarnessSwitch ?? failover.allowHarnessSwitch}
            onCheckedChange={(allowHarnessSwitch) => {
              onChange({ ...own, allowHarnessSwitch });
            }}
          />
        }
      />
      <NumberSetting
        isKept
        part={BACKUPS.waitMinutes}
        said={local.failover?.waitMinutes}
        above={failoverFrom.waitMinutes}
        usual={failover.waitMinutes}
        {...Settings.FAILOVER_WAIT_MINUTES}
        onSay={(waitMinutes) => onSave(withSaid(own, { waitMinutes }))}
      />
      <SettingsRow
        {...BACKUPS.switchAfterWait}
        {...fromOrReset(local.failover?.switchAfterWait, failoverFrom.switchAfterWait?.source, () => {
          onChange(withSaid(own, { switchAfterWait: undefined }));
        })}
        control={
          <Switch
            aria-label={BACKUPS.switchAfterWait.title}
            checked={own.switchAfterWait ?? failover.switchAfterWait}
            onCheckedChange={(switchAfterWait) => {
              onChange({ ...own, switchAfterWait });
            }}
          />
        }
      />
      <NumberSetting
        isKept
        part={BACKUPS.maxFailoversPerTurn}
        said={local.failover?.maxFailoversPerTurn}
        above={failoverFrom.maxFailoversPerTurn}
        usual={failover.maxFailoversPerTurn}
        min={0}
        max={Number.MAX_SAFE_INTEGER}
        onSay={(maxFailoversPerTurn) => onSave(withSaid(own, { maxFailoversPerTurn }))}
      />
      <NumberSetting
        isKept
        part={BACKUPS.delaySeconds}
        said={local.failover?.delaySeconds}
        above={failoverFrom.delaySeconds}
        usual={failover.delaySeconds}
        {...Settings.FAILOVER_DELAY_SECONDS}
        onSay={(delaySeconds) => onSave(withSaid(own, { delaySeconds }))}
      />
    </SettingsSection>
  );
}
