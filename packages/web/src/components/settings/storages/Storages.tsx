import {
  useAddStorage,
  useChangeStorage,
  useMoveStorage,
  useRemoveStorage,
  useStopMoving,
  useStorages,
  useUseStorage,
} from "@loft/client/queries/storages";
import { settingsParts } from "@loft/domain/SettingsPart";
import { pluginOfKind } from "@loft/domain/Storage";
import type { Storage, Unmoved } from "@loft/domain/Storage";
import { SHOWN_HERE } from "@loft/plugin/client/change";
import { addedTo } from "@loft/plugin/host/contributed";
import { StorageKinds } from "@loft/plugin/web/StorageKinds";
import { Things } from "@loft/ui/Things";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { Note, State } from "@loft/ui/notes";
import * as FileSize from "@loft/utils/FileSize";
import type { Reason } from "@loft/utils/Reason";
import { Link } from "@tanstack/react-router";
import type * as Effect from "effect/Effect";
import { ArrowRightLeftIcon, FilePlusIcon } from "lucide-react";
import { useState } from "react";

import { SettingsLink } from "#/components/frame/SettingsLink.tsx";
import { usePlugins } from "#/plugins/plugins.ts";
import { PluginDialog } from "#/components/plugins/PluginDialog.tsx";

const NONE: ReadonlyArray<never> = [];
export const { storages: STORAGES } = settingsParts({
  storages: {
    title: "Storages",
    description: "Where files from threads and archives of sandboxes are kept.",
    words: "bucket storage backup cloud folder server where move migrate size usage disk space taken",
  },
});

/** Whether it can have new files, and those of others. */
const isOpen = ({ moving, isAway }: Storage) => moving === null && !isAway;

/** The kinds that somebody could add one of now. */
const useKinds = () => addedTo(usePlugins().contributed, StorageKinds);
type Kind = ReturnType<typeof useKinds>[number];

interface KindDialogProps {
  readonly kind: Kind;
  readonly storage: Storage | undefined;
  readonly onClose: () => void;
}

/** The plugin's form, for a new storage of its kind or for one that is there. */
function KindDialog({ kind: { plugin, thing }, storage, onClose }: KindDialogProps) {
  const [add, change] = [useAddStorage(), useChangeStorage()];
  return (
    <PluginDialog plugin={plugin} onClose={onClose}>
      <thing.Dialog
        storage={storage}
        onSave={({ name, settings, credential }): Effect.Effect<unknown, Reason> =>
          storage === undefined
            ? add.run({ name, place: { _tag: "Plugin", kind: thing.kind, settings, credential } })
            : change.run({ storageId: storage.id, name, settings, credential })
        }
        onClose={onClose}
      />
    </PluginDialog>
  );
}

/** Whose files nobody can have now. */
function Away({ plugin, takesNew }: { readonly plugin: string; readonly takesNew: boolean }) {
  const { infos = [] } = usePlugins();
  return (
    <div className="pt-1.5">
      <Note tone="warning">
        The plugin {infos.find(({ id }) => id === plugin)?.name ?? plugin} is off or not running. Until it's back, files
        here can't be opened{takesNew && ", and new ones can't be saved"}.{" "}
        <SettingsLink section="plugins" row={plugin} className="underline underline-offset-4">
          Plugins
        </SettingsLink>
      </Note>
    </div>
  );
}

/** Where files and archives are, and what brings them from one to another. */
export function Storages() {
  const { data: storages = NONE, error } = useStorages();
  const [use, move, stop, remove] = [useUseStorage(), useMoveStorage(), useStopMoving(), useRemoveStorage()];
  const kinds = useKinds();
  const kindOf = ({ place }: Storage) =>
    place._tag === "Plugin" ? kinds.find(({ thing }) => thing.kind === place.kind) : undefined;
  const [adding, setAdding] = useState<Kind>();
  const [only, ...others] = kinds;
  const nameOf = (id: string) => storages.find((one) => one.id === id)?.name ?? "";
  const list = (
    <Things
      {...STORAGES}
      words={[STORAGES.words, ...kinds.map(({ thing: { title, words = "" } }) => `${title} ${words}`)].join(" ")}
      learnMore="Everything is encrypted before it is stored."
      empty={null}
      things={storages}
      error={error ?? use.error ?? move.error ?? stop.error}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={(one) =>
        [FileSize.say(one.size), one.place._tag === "Plugin" && kindOf(one)?.thing.detail(one.place.settings)]
          .filter(Boolean)
          .join(" · ")
      }
      state={({ takesNew, moving, isAway }) =>
        isAway ? (
          <State tone="warning">Unavailable</State>
        ) : moving !== null && moving.problem === null ? (
          <State tone="quiet">
            <span className="tabular-nums">
              To {nameOf(moving.to)}, {Math.floor(moving.done * 100)} %
            </span>
          </State>
        ) : (
          takesNew && <State tone="good">New files</State>
        )
      }
      control={({ id, name, moving }) =>
        moving !== null && (
          <Button
            size="xs"
            variant="outline"
            aria-label={`Stop moving ${name}`}
            disabled={stop.isPending}
            onClick={() => {
              stop.mutate(id, { failed: SHOWN_HERE });
            }}
          >
            Stop
          </Button>
        )
      }
      entries={(one) => [
        !one.takesNew &&
          isOpen(one) && {
            label: "Use for new files",
            icon: FilePlusIcon,
            onSelect: () => {
              use.mutate(one.id, { failed: SHOWN_HERE });
            },
          },
        isOpen(one) &&
          storages.length > 1 && {
            label: "Move all to",
            icon: ArrowRightLeftIcon,
            items: storages
              .filter((other) => other.id !== one.id && isOpen(other))
              .map(({ id, name }) => ({
                label: name,
                onSelect: () => {
                  move.mutate({ storageId: one.id, to: id }, { failed: SHOWN_HERE });
                },
              })),
          },
      ]}
      more={({ id, moving, isAway, place, takesNew }) =>
        isAway && place._tag === "Plugin" ? (
          <Away plugin={pluginOfKind(place.kind)} takesNew={takesNew} />
        ) : (
          moving !== null &&
          moving.problem !== null && (
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1.5">
              <Note tone="warning">
                {moving.problem}
                {moving.unmoved.length > 0 && ": "}
                {moving.unmoved.map((one, index) => (
                  <span key={`${one.name} ${String(index)}`}>
                    {index > 0 && ", "}
                    <Left one={one} />
                  </span>
                ))}
              </Note>
              <Button
                size="xs"
                variant="outline"
                disabled={move.isPending}
                onClick={() => {
                  move.mutate({ storageId: id, to: moving.to }, { failed: SHOWN_HERE });
                }}
              >
                Try again
              </Button>
            </div>
          )
        )
      }
      opens={(one) => (kindOf(one) === undefined ? "nothing" : "change")}
      {...((only === undefined || others.length > 0) && {
        ways: kinds.map((kind) => ({
          label: `${kind.thing.title}…`,
          icon: kind.thing.icon,
          onSelect: () => {
            setAdding(kind);
          },
        })),
      })}
      dialog={(storage, onClose) => {
        const kind = storage === undefined ? only : kindOf(storage);
        return <>{kind !== undefined && <KindDialog kind={kind} storage={storage} onClose={onClose} />}</>;
      }}
      isLasting={({ place, takesNew, count }) => place._tag === "Folder" || takesNew || count > 0}
      warning={() => "It's empty, and Loft only stops using it."}
      onRemove={({ id }) => remove.mutateAsync(id)}
    />
  );
  return (
    <>
      {list}
      <DialogPresence>
        {adding === undefined ? undefined : (
          <KindDialog
            kind={adding}
            storage={undefined}
            onClose={() => {
              setAdding(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

/** What was not moved, with where a person finds it. */
const Left = ({ one }: { readonly one: Unmoved }) =>
  one._tag === "Archive" ? (
    `the archive of ${one.name}`
  ) : one.thread === null ? (
    one.name
  ) : (
    <>
      {one.name} in{" "}
      <Link
        to="/threads/$threadId"
        params={{ threadId: one.thread.id }}
        search={{ settings: undefined, row: undefined }}
        className="underline underline-offset-2"
      >
        {one.thread.title}
      </Link>
    </>
  );
