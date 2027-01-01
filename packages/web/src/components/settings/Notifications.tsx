import {
  useChannels,
  useDevices,
  usePushKey,
  useSetChannel,
  useTryChannel,
  useTryDevice,
} from "@loft/client/queries/notifications";
import { TRIAL } from "@loft/domain/Notification";
import type { Channel, ChannelId, ChannelTells, Device } from "@loft/domain/Notification";
import type { NotificationChoice } from "@loft/domain/NotificationChoice";
import { changedBy, withSaid } from "@loft/domain/SettingsChange";
import { pluginPageId } from "@loft/domain/SettingsPlace";
import { settingsParts } from "@loft/domain/SettingsPart";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import type { SettingsThingsProps } from "@loft/plugin/web/SettingsPage";
import { Button } from "@loft/ui/button";
import { Problem, State } from "@loft/ui/notes";
import { fromOrReset, OpenSource, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { Select, SelectSeveral } from "@loft/ui/select";
import { Switch } from "@loft/ui/switch";
import { showToast } from "@loft/ui/toasts";
import { useNow } from "@loft/ui/useNow";
import * as Elapsed from "@loft/utils/Elapsed";
import * as Plural from "@loft/utils/Plural";
import { BellIcon } from "lucide-react";
import { useEffect, useState } from "react";

import type { OwnPage } from "#/components/frame/page.ts";
import { useOpenSettings } from "#/components/frame/SettingsLink.tsx";
import { OnlyEverywhere, SameInAllZones, usePlaceSettings } from "#/components/settings/place.tsx";
import { iconOf, placesOf } from "#/components/settings/plugins/ofPlugin.ts";
import { useOpenSource } from "#/components/settings/useOpenSource.ts";
import { usePlugins } from "#/plugins/plugins.ts";
import { deviceName } from "@loft/client/settings/deviceName";
import type { PushHere } from "#/connection/push.ts";
import { host } from "#/host/here.ts";
import { useAddThisBrowser, usePushHere, useRemoveDevice, useTurnApp } from "#/queries/notificationsHere.ts";

const PARTS = settingsParts({
  devices: { title: "Devices", words: "push browser phone desktop turn on allow" },
  channels: { title: "Channel setup", words: "other ways telegram slack ntfy plugin chat" },
  delivery: { title: "Channels" },
  active: {
    title: "Active channels",
    description: "Only channels turned on in Everywhere can send notifications.",
    words: "telegram slack ntfy chat",
  },
  when: { title: "When" },
  asks: {
    title: "An agent needs you",
    description: "To answer a question, approve something or give a credential.",
    words: "asks request permission",
  },
  failed: { title: "A turn failed", words: "error broke" },
  done: { title: "A turn you started is done", words: "finished ready complete" },
  shown: { title: "What they show" },
  names: {
    title: "Thread title",
    description: "If off, notifications only say that Loft needs you.",
    words: "privacy private lock screen names",
  },
});

const WHEN = ["asks", "failed", "done"] as const satisfies ReadonlyArray<NotificationChoice>;

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });
const NONE: ReadonlyArray<Device> = [];

/** What stands in the way in this browser, where that is so. */
const IN_THE_WAY: Readonly<Partial<Record<PushHere["may"], { readonly title: string; readonly description: string }>>> =
  {
    homeScreen: {
      title: "Add Loft to the home screen",
      description: "To get notifications here, tap Share, then Add to Home Screen, and open Loft from there.",
    },
    blocked: {
      title: "This browser blocks notifications",
      description: "Allow them for this address in the browser's settings.",
    },
    oldApp: {
      title: "This version of the app can't notify you",
      description: "Update the app to get notifications.",
    },
    none: {
      title: "This browser can't notify you",
      description: "Notifications need HTTPS or localhost, and a browser with push support.",
    },
  };

function Notifications() {
  return (
    <>
      <OnlyEverywhere>
        <Devices />
        <Channels />
      </OnlyEverywhere>
      <NotificationChoices />
      <SameInAllZones what="Devices and channel setup" />
    </>
  );
}

const tryHere = () => {
  host.notifier?.show({
    id: crypto.randomUUID(),
    tag: TRIAL,
    title: "Loft",
    body: "Notifications work here",
    path: "/",
  });
};

/** The desktop app, which nobody sends anything: it hears from its own page what there is. */
function ThisApp({ isOn }: Pick<PushHere, "isOn">) {
  const turn = useTurnApp();
  const [isRefused, setRefused] = useState(false);
  useEffect(
    () =>
      host.notifier?.onRefused(() => {
        setRefused(true);
      }),
    [],
  );
  return (
    <SettingsRow
      id={null}
      title="This app"
      description={
        isRefused
          ? "The notification wasn't shown. Allow notifications from Loft in your system settings."
          : isOn
            ? "Even while its window is closed."
            : undefined
      }
      state={isRefused ? <State tone="bad">Blocked</State> : undefined}
      control={
        <div className="flex gap-2">
          {isOn && (
            <Button
              size="xs"
              variant="outline"
              onClick={() => {
                setRefused(false);
                tryHere();
              }}
            >
              Test
            </Button>
          )}
          <Button
            size="xs"
            variant={isOn ? "outline" : "default"}
            onClick={() => {
              setRefused(false);
              turn.mutate(!isOn, { failed: "Couldn't change notifications" });
              if (!isOn) {
                // A Mac asks whether it may as the first one comes, so that is now.
                tryHere();
              }
            }}
          >
            {isOn ? "Turn off" : "Turn on"}
          </Button>
        </div>
      }
    />
  );
}

function Devices() {
  const { data: devices = NONE, error } = useDevices();
  const { data: here } = usePushHere();
  const { data: key, error: keyError } = usePushKey();
  const add = useAddThisBrowser();
  const remove = useRemoveDevice();
  const trial = useTryDevice();
  const now = useNow();
  const isOn = here?.isOn === true && devices.some(({ isHere }) => isHere);
  const inTheWay = here === undefined ? undefined : IN_THE_WAY[here.may];
  return (
    <>
      <SettingsSection {...PARTS.devices}>
        {here?.may === "yes" && !isOn && (
          <SettingsRow
            id={null}
            title="This browser"
            control={
              <Button
                size="xs"
                disabled={key === undefined || add.isPending}
                onClick={() => {
                  if (key !== undefined) {
                    add.mutate(key, { failed: SHOWN_HERE });
                  }
                }}
              >
                Turn on
              </Button>
            }
          />
        )}
        {here?.may === "app" && <ThisApp isOn={here.isOn} />}
        {inTheWay !== undefined && <SettingsRow id={null} {...inTheWay} />}
        {devices.map((device) => {
          const { id, userAgent, isHere, hasExpired, addedAt, toldAt } = device;
          const name = deviceName(userAgent);
          return (
            <SettingsRow
              key={id}
              id={id}
              title={name}
              description={[
                `Since ${date.format(addedAt)}`,
                ...(toldAt === null ? [] : [`Notified ${Elapsed.ago(toldAt, now)}`]),
                ...(hasExpired ? ["Signed out, but still gets notifications"] : []),
              ].join(" · ")}
              state={isHere ? <State tone="good">This browser</State> : undefined}
              control={
                <div className="flex gap-2">
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Test ${name}`}
                    disabled={trial.isPending}
                    onClick={() => {
                      trial.mutate(id, { failed: SHOWN_HERE });
                    }}
                  >
                    Test
                  </Button>
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Remove ${name}`}
                    disabled={remove.isPending}
                    onClick={() => {
                      remove.mutate({ id, isHere }, { failed: SHOWN_HERE });
                    }}
                  >
                    Remove
                  </Button>
                </div>
              }
            />
          );
        })}
      </SettingsSection>
      <Problem error={error} />
      <Problem error={keyError} />
      <Problem error={add.error} />
      <Problem error={remove.error} />
      <Problem error={trial.error} />
    </>
  );
}

const NO_CHANNELS: ReadonlyArray<Channel> = [];
const rowOf = (id: ChannelId) => `channel.${id}`;
const TELLS = [
  ["off", "Off"],
  ["all", "Everything"],
  ["asks", "Only when an agent needs you"],
] as const satisfies ReadonlyArray<readonly [ChannelTells | "off", string]>;

/** What plugins have beside browsers; nothing where none has any. */
function Channels() {
  const { data: channels = NO_CHANNELS, error } = useChannels();
  const { contributed } = usePlugins();
  const openSettings = useOpenSettings();
  const set = useSetChannel();
  const trial = useTryChannel();
  const now = useNow();
  return (
    <>
      {channels.length > 0 && (
        <SettingsSection {...PARTS.channels}>
          {channels.map(({ id, of, title, isReady, tells, toldAt }) => (
            <SettingsRow
              key={id}
              id={rowOf(id)}
              icon={iconOf(of, contributed)}
              title={title}
              description={toldAt === null ? undefined : `Notified ${Elapsed.ago(toldAt, now)}`}
              control={
                isReady ? (
                  <div className="flex items-center gap-2">
                    <Button
                      size="xs"
                      variant="outline"
                      aria-label={`Test ${title}`}
                      disabled={trial.isPending}
                      onClick={() => {
                        trial.mutate(id, {
                          failed: `Couldn't send to ${title}`,
                          onSuccess: () => {
                            showToast({ says: `Sent to ${title}` });
                          },
                        });
                      }}
                    >
                      Test
                    </Button>
                    <Select
                      aria-label={title}
                      value={(set.isPending && set.variables.id === id ? set.variables.tells : tells) ?? "off"}
                      options={TELLS}
                      onChange={(next) => {
                        set.mutate({ id, tells: next === "off" ? null : next }, { failed: SHOWN_HERE });
                      }}
                    />
                  </div>
                ) : (
                  <Button
                    size="xs"
                    variant="outline"
                    aria-label={`Set up ${title}`}
                    onClick={() => {
                      const [place] = placesOf(of, contributed);
                      openSettings(place?.section ?? pluginPageId(of), place?.row);
                    }}
                  >
                    Set up…
                  </Button>
                )
              }
            />
          ))}
        </SettingsSection>
      )}
      <Problem error={error} />
      <Problem error={set.error} />
    </>
  );
}

const ALL = "*";

function ActiveChannels() {
  const { data: channels = NO_CHANNELS, error } = useChannels();
  const { settings, local, inherited, change, kind } = usePlaceSettings();
  const above = inherited.notificationChannels;
  const chosen = settings.notificationChannels ?? above?.value ?? "all";
  const options = new Map(channels.map(({ id, title, tells }) => [id, tells === null ? `${title} (off)` : title]));
  if (chosen !== "all") {
    for (const id of chosen) {
      if (!options.has(id)) {
        options.set(id, `${id} (unavailable)`);
      }
    }
  }

  const say = (notificationChannels: typeof chosen | null) => change(changedBy(settings, { notificationChannels }));
  return (
    <>
      <SettingsRow
        {...PARTS.active}
        {...fromOrReset(local.notificationChannels, above?.source, () => say(null))}
        control={
          <SelectSeveral<ChannelId | typeof ALL>
            aria-label={PARTS.active.title}
            none="No channels"
            countOf={(count) => Plural.count(count, "channel")}
            options={[[ALL, "All channels"], ...options]}
            value={chosen === "all" ? [ALL] : chosen}
            onChange={(ids) =>
              say(chosen !== "all" && ids.includes(ALL) ? "all" : ids.filter((id): id is ChannelId => id !== ALL))
            }
          />
        }
      />
      {kind !== "global" && <Problem error={error} />}
    </>
  );
}

export function NotificationChoices() {
  const { settings, local, inherited, change, problem } = usePlaceSettings();
  const openSource = useOpenSource("notifications");
  const said = settings.notifications ?? {};

  const row = (choice: NotificationChoice) => {
    const above = inherited.notifications.get(choice);
    const say = (on: boolean | undefined) => {
      change(withSaid(settings, { notifications: withSaid(said, { [choice]: on }) }));
    };
    return (
      <SettingsRow
        key={choice}
        {...PARTS[choice]}
        {...fromOrReset(local.notifications?.[choice], above?.source, () => say(undefined))}
        control={
          <Switch
            aria-label={PARTS[choice].title}
            checked={said[choice] ?? above?.value ?? true}
            onCheckedChange={say}
          />
        }
      />
    );
  };

  return (
    <OpenSource value={openSource}>
      <SettingsSection {...PARTS.delivery}>
        <ActiveChannels />
      </SettingsSection>
      <SettingsSection {...PARTS.when}>{WHEN.map(row)}</SettingsSection>
      <SettingsSection {...PARTS.shown}>{row("names")}</SettingsSection>
      <Problem error={problem} />
    </OpenSource>
  );
}

function Notified({ children }: SettingsThingsProps) {
  const { data: devices = NONE } = useDevices();
  const { data: channels = NO_CHANNELS } = useChannels();
  return children([
    ...devices.map(({ id, userAgent }) => ({ key: id, title: deviceName(userAgent), detail: PARTS.devices.title })),
    ...channels.map(({ id, title }) => ({ key: rowOf(id), title, detail: PARTS.channels.title })),
  ]);
}

export const notificationsPage: OwnPage = {
  name: "notifications",
  title: "Notifications",
  isByPlace: true,
  icon: BellIcon,
  words: "push alerts sound mute quiet",
  parts: Object.values(PARTS),
  Things: Notified,
  body: Notifications,
};
