import { SHOWN_HERE, useChanging } from "@loft/plugin/client/change";
import type { Reason } from "@loft/utils/Reason";
import * as Effect from "effect/Effect";
import { storagesNow } from "@loft/client/queries/storages";
import { useUpdatables } from "@loft/client/queries/updates";
import type { PluginInfo } from "@loft/domain/Plugin";
import { PLUGINS, updatableId } from "@loft/domain/Updatable";
import type { Updatable } from "@loft/domain/Updatable";
import { isTrusted, signerName } from "@loft/domain/PluginSigner";
import { Button } from "@loft/ui/button";
import type { MenuEntry } from "@loft/ui/ContextMenu";
import { ConfirmDialog, DialogPresence, ViewDialog } from "@loft/ui/dialogs";
import { Note, State } from "@loft/ui/notes";
import { Switch } from "@loft/ui/switch";
import * as Plural from "@loft/utils/Plural";
import * as Match from "effect/Match";
import { NewspaperIcon, PinIcon, RefreshCwIcon, WrenchIcon } from "lucide-react";
import { useState } from "react";
import type { ReactElement, ReactNode } from "react";

import { ToolsOfSet } from "#/components/permissions/ToolsOfSet.tsx";
import { UpdatePlugin } from "#/components/settings/AddPluginDialog.tsx";
import { doingWords, UpdateControl } from "#/components/settings/UpdatableList.tsx";
import { ErasePluginDialog } from "#/components/settings/ErasePluginDialog.tsx";
import { RemovePluginDialog } from "#/components/settings/RemovePluginDialog.tsx";
import { useNotStarted, usePlugins } from "#/plugins/plugins.ts";
import { pluginOfKind } from "@loft/domain/Storage";
import type { Storage } from "@loft/domain/Storage";
import { keepPlugin, takePlugin, turnPlugin, updatePluginItself } from "@loft/client/plugins/plugins";

function Standing({
  info: { state, stopsAfter, setup },
  all,
}: {
  readonly info: PluginInfo;
  readonly all: ReadonlyArray<PluginInfo>;
}) {
  if (stopsAfter !== undefined) {
    const [first, ...more] = stopsAfter;
    return (
      <State tone="warning">
        Waiting for {first}
        {more.length > 0 && ` and ${more.length} more`}
      </State>
    );
  }
  if (setup !== undefined) {
    return Match.valueTags(setup, {
      Getting: ({ part }) => <State tone="quiet">Installing {Math.floor(part * 100)}%</State>,
      Failed: () => <State tone="bad">Not installed</State>,
    });
  }
  return Match.valueTags(state, {
    Running: () => null,
    Off: () => null,
    Waiting: ({ on }) => <State tone="warning">Waiting for {all.find(({ id }) => id === on)?.name ?? on}</State>,
    Broken: () => <State tone="bad">Didn't start</State>,
  });
}

/** Whether nobody vouches for it, for as long as that is so. */
function Signed({ info: { signer } }: { readonly info: PluginInfo }) {
  return signer === undefined || isTrusted(signer) ? null : (
    <State tone="warning">{signer === null ? "Not signed" : "Not trusted"}</State>
  );
}

/** What can be taken away of it, which is its data where it came with Loft. */
export const removeLabel = ({ version, inPlaceOf }: PluginInfo): string =>
  version === undefined ? "Delete its data…" : inPlaceOf === undefined ? "Remove…" : "Back to the built-in one…";
/** Whether nothing of it can be taken away now. */
export const isLasting = ({ state, version, comesAlong }: PluginInfo): boolean =>
  comesAlong === true || (state._tag !== "Off" && version === undefined);
export const removal = (plugin: PluginInfo, onClose: () => void): ReactElement =>
  plugin.version === undefined ? (
    <ErasePluginDialog plugin={plugin} onClose={onClose} />
  ) : (
    <RemovePluginDialog plugin={plugin} onClose={onClose} />
  );

/** The storages that nothing opens without a plugin, as far as they are used. */
const usedOf = (id: PluginInfo["id"]) =>
  Effect.map(storagesNow, (all) =>
    all.filter(
      ({ place, count, takesNew }) =>
        place._tag === "Plugin" && pluginOfKind(place.kind) === id && (count > 0 || takesNew),
    ),
  );

/** What nobody can do while such storages are away. */
const lossOf = (storages: ReadonlyArray<Storage>): string => {
  const count = storages.reduce((sum, one) => sum + one.count, 0);
  const fresh = storages.find(({ takesNew }) => takesNew);
  return [
    count > 0 &&
      `${Plural.count(count, "file or archive", "files and archives")} in ${storages.map(({ name }) => name).join(", ")} can't be opened until it's on again.`,
    fresh !== undefined && `New files go to ${fresh.name}, and can't be saved meanwhile.`,
  ]
    .filter(Boolean)
    .join(" ");
};

/** What becomes of its newer version, as the list of updates has it. */
const Going = ({ thing }: { readonly thing: Updatable | undefined }) =>
  thing?.doing && (
    <>
      <State tone="quiet">{doingWords(thing.doing)}</State>
      <UpdateControl thing={thing} />
    </>
  );

/** What a plugin has beside its name, wherever it is shown: how it does, its switch, and all that can be done with it. */
export function usePluginRow() {
  const { infos = [] } = usePlugins();
  const notStarted = useNotStarted();
  /** One that a person is asked about before it is turned off. */
  const [leaving, setLeaving] = useState<{
    readonly id: PluginInfo["id"];
    readonly storages: ReadonlyArray<Storage>;
  }>();
  const turn = useChanging(({ id, isOn }: Pick<PluginInfo, "id"> & { readonly isOn: boolean }) =>
    Effect.flatMap(isOn ? Effect.succeed([]) : usedOf(id), (storages) => {
      if (storages.length === 0) {
        return turnPlugin(id, isOn);
      }
      setLeaving({ id, storages });
      return Effect.void;
    }),
  );
  const change = useChanging((what: Effect.Effect<void, Reason>) => what);
  /** The build that the person is asked about. Another one that comes meanwhile is another question. */
  const [asked, setAsked] = useState<string>();
  const chosen = infos.find(({ newer }) => newer !== undefined && newer.build === asked);
  const [ofTools, setOfTools] = useState<PluginInfo["id"]>();
  const withTools = infos.find(({ id }) => id === ofTools);
  const { things = [] } = useUpdatables().data ?? {};
  /** One whose newer version waits for agents, or is on its way. */
  const goingOn = (id: PluginInfo["id"]) =>
    things.find((thing) => thing.id === updatableId(PLUGINS, id) && thing.doing !== null);

  return {
    error: turn.error ?? change.error,
    state: (info: PluginInfo): ReactNode => (
      <>
        <Signed info={info} />
        <Standing info={info} all={infos} />
      </>
    ),
    control: (info: PluginInfo): ReactNode => (
      <>
        {goingOn(info.id) !== undefined && <Going thing={goingOn(info.id)} />}
        {info.newer !== undefined && goingOn(info.id) === undefined && (
          <Button
            size="xs"
            variant="outline"
            onClick={() => {
              setAsked(info.newer?.build);
            }}
          >
            Update to {info.newer.version}
          </Button>
        )}
        <Switch
          size="sm"
          aria-label={info.name}
          checked={info.state._tag !== "Off"}
          disabled={turn.isPending}
          onCheckedChange={(isOn) => {
            turn.mutate({ id: info.id, isOn }, { failed: SHOWN_HERE });
          }}
        />
      </>
    ),
    entries: (info: PluginInfo): ReadonlyArray<MenuEntry> => [
      info.tools.length > 0 && {
        label: "Tools…",
        icon: WrenchIcon,
        onSelect: () => {
          setOfTools(info.id);
        },
      },
      info.newer !== undefined && {
        label: `What is new in ${info.newer.version}`,
        icon: NewspaperIcon,
        onSelect: () => {
          setAsked(info.newer?.build);
        },
      },
      info.inPlaceOf !== undefined && {
        label: "Keep this version when Loft updates",
        icon: PinIcon,
        detail: info.isKept === true ? "On" : "Off",
        onSelect: () => {
          change.mutate(keepPlugin(info.id, info.isKept !== true), { failed: SHOWN_HERE });
        },
      },
      // Of one that is not signed nobody knows whether a newer one is from the same.
      info.from !== undefined &&
        isTrusted(info.signer) && {
          label: "Update automatically",
          icon: RefreshCwIcon,
          detail: info.updatesItself === true ? "On" : "Off",
          onSelect: () => {
            change.mutate(updatePluginItself(info.id, info.updatesItself !== true), { failed: SHOWN_HERE });
          },
        },
    ],
    more: ({ id, state, setup, problems, version, from, failed, signer }: PluginInfo): ReactNode =>
      (state._tag === "Broken" ||
        notStarted.has(id) ||
        setup?._tag === "Failed" ||
        problems.length > 0 ||
        failed !== undefined ||
        version !== undefined) && (
        <div className="grid gap-1.5">
          {version !== undefined && (
            <p className="text-xs wrap-anywhere text-muted-foreground">
              {[version, from, signer && `signed by ${signerName(signer)}`].filter(Boolean).join(" · ")}
            </p>
          )}
          {failed !== undefined && (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Note tone="bad">
                  {failed.version} didn't start, so {version ?? "the version that came with Loft"} is running again:{" "}
                  {failed.detail}
                </Note>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={change.isPending}
                onClick={() => {
                  change.mutate(takePlugin(failed.build), { failed: SHOWN_HERE });
                }}
              >
                Try again
              </Button>
            </div>
          )}
          {setup?._tag === "Failed" && (
            <div className="flex items-start gap-2">
              <div className="min-w-0 flex-1">
                <Note tone="bad">{setup.detail}</Note>
              </div>
              <Button
                size="xs"
                variant="outline"
                disabled={turn.isPending}
                onClick={() => {
                  turn.mutate({ id, isOn: true }, { failed: SHOWN_HERE });
                }}
              >
                Try again
              </Button>
            </div>
          )}
          {state._tag === "Broken" && <Note tone="bad">{state.detail}</Note>}
          {notStarted.has(id) && <Note tone="bad">Its part of the app didn't start: {notStarted.get(id)}</Note>}
          {problems.map(({ about, detail }) => (
            <Note key={about} tone="warning">
              What it collects from threads ({about}) is no longer updated: {detail}. Turn the plugin off and on to try
              again.
            </Note>
          ))}
        </div>
      ),
    dialogs: (
      <>
        <DialogPresence>
          {leaving === undefined ? undefined : (
            <ConfirmDialog
              title={`Turn off ${infos.find(({ id }) => id === leaving.id)?.name ?? leaving.id}?`}
              description={lossOf(leaving.storages)}
              action="Turn off"
              onConfirm={() => turnPlugin(leaving.id, false)}
              onClose={() => {
                setLeaving(undefined);
              }}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {chosen?.newer === undefined ? undefined : (
            <UpdatePlugin
              plugin={chosen}
              newer={chosen.newer}
              onClose={() => {
                setAsked(undefined);
              }}
            />
          )}
        </DialogPresence>
        <DialogPresence>
          {withTools === undefined ? undefined : (
            <ViewDialog
              title={withTools.name}
              width="sm:max-w-xl"
              onClose={() => {
                setOfTools(undefined);
              }}
            >
              {withTools.tools.map(({ set: name, tools }) => (
                <ToolsOfSet
                  key={name}
                  set={name}
                  by="plugin"
                  tools={tools.map((tool) => ({
                    ...tool,
                    title: tool.name,
                    description: "",
                    isDangerousByName: false,
                  }))}
                />
              ))}
            </ViewDialog>
          )}
        </DialogPresence>
      </>
    ),
  };
}
