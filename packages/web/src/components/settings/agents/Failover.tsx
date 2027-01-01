import type { Profile, ProfileId } from "@loft/domain/Profile";
import * as Settings from "@loft/domain/Settings";
import { withSaid } from "@loft/domain/SettingsChange";
import { settingsParts } from "@loft/domain/SettingsPart";
import { NumberSetting } from "@loft/ui/NumberSetting";
import { Select } from "@loft/ui/select";
import { fromOrReset, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Switch } from "@loft/ui/switch";

export const BACKUPS = settingsParts({
  failover: {
    title: "Automatic failover",
    description:
      "If a provider can't answer, the thread tries these profiles in order and stays with the first that works.",
    words: "backup fallback outage rate limit quota",
  },
  backupProfiles: { title: "Backup profiles", words: "fallback order" },
  allowHarnessSwitch: {
    title: "Allow a different harness",
    description: "Hand off the thread if a backup needs another harness.",
  },
  maxFailoversPerTurn: { title: "Maximum switches per turn", description: "0 means never." },
  delaySeconds: { title: "Delay before switching, seconds", description: "0 means switch immediately." },
});

interface FailoverProps {
  readonly profiles: ReadonlyArray<Profile>;
  readonly own: Settings.Failover | undefined;
  readonly inherited: Settings.Resolved;
  readonly onChange: (value: Settings.Failover) => void;
  readonly onSave: (value: Settings.Failover) => Promise<unknown> | void;
}

const EMPTY: Settings.Failover = {};

export function Failover({ profiles, own = EMPTY, inherited, onChange, onSave }: FailoverProps) {
  const { failover, failoverFrom } = inherited;
  const order = own.profiles ?? failover.profiles;
  const names = new Map(profiles.map(({ id, name }) => [id, name]));
  const nameOf = (id: ProfileId) => names.get(id) ?? "Unavailable profile";
  const listed = order.map((id, at) => [id, `${at + 1}. ${nameOf(id)}`] as const);
  const left = [...names].filter(([id]) => !order.includes(id));

  return (
    <SettingsSection {...BACKUPS.failover}>
      <SettingsRow
        {...BACKUPS.backupProfiles}
        says={order.map(nameOf)}
        {...fromOrReset(own.profiles, failoverFrom.profiles?.source, () => {
          onChange(withSaid(own, { profiles: undefined }));
        })}
        description={profiles.length === 0 ? "Add a profile before choosing a backup." : undefined}
        control={
          <div className="flex flex-col gap-1.5">
            {order.map((id, at) => (
              <Select<ProfileId | "">
                key={id}
                className="w-34 sm:w-44"
                aria-label={`Backup profile ${at + 1}`}
                value={id}
                options={[["", "Remove"], ...listed, ...left]}
                onChange={(next) => {
                  const changed =
                    next === ""
                      ? order.filter((one) => one !== id)
                      : order.map((one) => (one === id ? next : one === next ? id : one));
                  onChange({ ...own, profiles: changed });
                }}
              />
            ))}
            {left.length > 0 && (
              <Select<ProfileId | "">
                className="w-34 sm:w-44"
                aria-label="Add backup profile"
                value=""
                options={[["", "Add…"], ...left]}
                onChange={(next) => {
                  if (next !== "") {
                    onChange({ ...own, profiles: [...order, next] });
                  }
                }}
              />
            )}
          </div>
        }
      />
      <SettingsRow
        {...BACKUPS.allowHarnessSwitch}
        {...fromOrReset(own.allowHarnessSwitch, failoverFrom.allowHarnessSwitch?.source, () => {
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
        part={BACKUPS.maxFailoversPerTurn}
        said={own.maxFailoversPerTurn}
        above={failoverFrom.maxFailoversPerTurn}
        usual={failover.maxFailoversPerTurn}
        min={0}
        max={Number.MAX_SAFE_INTEGER}
        onSay={(maxFailoversPerTurn) => onSave(withSaid(own, { maxFailoversPerTurn }))}
      />
      <NumberSetting
        isKept
        part={BACKUPS.delaySeconds}
        said={own.delaySeconds}
        above={failoverFrom.delaySeconds}
        usual={failover.delaySeconds}
        {...Settings.FAILOVER_DELAY_SECONDS}
        onSay={(delaySeconds) => onSave(withSaid(own, { delaySeconds }))}
      />
    </SettingsSection>
  );
}
