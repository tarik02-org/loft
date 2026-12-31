import { settingsParts } from "@loft/domain/SettingsPart";
import type { Command } from "@loft/plugin/client/Command";
import { MenuButton } from "@loft/ui/ContextMenu";
import { ShownThing } from "@loft/ui/ShownThing";
import { Tip } from "@loft/ui/Tip";
import { Button } from "@loft/ui/button";
import { Keys } from "@loft/ui/kbd";
import { Empty } from "@loft/ui/notes";
import { ListFilter, SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import { useIsSearched } from "@loft/ui/settingsSearch";
import { useHotkeyRecorder } from "@tanstack/react-hotkeys";
import type { HotkeyChord } from "@tanstack/react-hotkeys";
import { EllipsisIcon, KeyboardIcon, TriangleAlertIcon } from "lucide-react";
import { useContext, useState } from "react";

import { useShortcuts } from "@loft/client/commands/context";
import { findCommands, groupsOf } from "@loft/client/commands/groups";
import { conflictsOf, isFree, isKept, isOfTerminal, isSameKey, keysOf, shownKeys } from "@loft/client/commands/keys";
import { thingsOf } from "#/components/frame/page.ts";
import type { OwnPage } from "#/components/frame/page.ts";

const PARTS = settingsParts({
  reset: { title: "Reset all shortcuts", description: "Sets all shortcuts back to their defaults.", words: "default" },
});

const groupKey = (title: string) => `group ${title}`;

/** What keys do, and other keys for it. */
function Shortcuts() {
  const { commands, changed, resetAll } = useShortcuts();
  const [query, setQuery] = useState("");
  const { id: cameFor } = useContext(ShownThing);
  const count = Object.keys(changed).length;
  const isSearched = useIsSearched();
  const found = new Set(findCommands(commands, isSearched ? "" : query));
  // One that somebody came for is shown whatever they have looked for before.
  const groups = groupsOf(commands.filter((command) => found.has(command) || command.id === cameFor));
  return (
    <>
      <SettingsSection
        id={null}
        title="Shortcuts"
        description="Shortcuts are the same in every browser you open Loft in."
        plain
        filter={!isSearched && <ListFilter label="Search shortcuts" value={query} onChange={setQuery} />}
      >
        {groups.length === 0 && <Empty>No results</Empty>}
      </SettingsSection>
      {groups.map(({ title, commands: own }) => (
        <SettingsSection key={title} id={groupKey(title)} title={title}>
          {own.map((command) => (
            <ShortcutRow key={command.id} command={command} />
          ))}
        </SettingsSection>
      ))}
      <SettingsSection {...PARTS.reset}>
        <SettingsRow
          id={null}
          title={count === 0 ? "No changes" : `${count} changed`}
          control={
            <Button size="xs" variant="destructive-outline" disabled={count === 0} onClick={resetAll}>
              Reset all
            </Button>
          }
        />
      </SettingsSection>
    </>
  );
}

export const shortcutsPage: OwnPage = {
  name: "shortcuts",
  title: "Shortcuts",
  icon: KeyboardIcon,
  words: "keys keyboard hotkeys keybindings commands",
  parts: Object.values(PARTS),
  Things: thingsOf(useShortcuts, ({ commands, changed, platform, kept, partsOf }) => [
    ...groupsOf(commands).map(({ title }) => ({ key: groupKey(title), title, detail: "Keys" })),
    ...commands.map((command) => ({
      key: command.id,
      title: command.title,
      words: shownKeys(command, changed, kept, platform)
        .map((key) => partsOf(key).join("+"))
        .join(" "),
    })),
  ]),
  body: Shortcuts,
};

const WHERE = {
  terminal: "In a terminal",
  elsewhere: "Outside terminals",
  settings: "In the settings",
  file: "In a file",
} as const;

const listed = (commands: ReadonlyArray<Command>): string => commands.map(({ title }) => `“${title}”`).join(", ");

function ShortcutRow({ command }: { readonly command: Command }) {
  const { changed, change, platform, kept, bindings, partsOf } = useShortcuts();
  const keys = keysOf(command, changed);
  const shown = shownKeys(command, changed, kept, platform);
  /** Which of its keys is recorded anew; one more after the last. */
  const [place, setPlace] = useState(0);
  const [refused, setRefused] = useState<string>();
  /** One that was recorded, but does something else already. */
  const [taken, setTaken] = useState<HotkeyChord>();
  const save = (key: HotkeyChord) => {
    const others = keys.filter((other, index) => index !== place && !isSameKey(other, key, platform));
    change(command.id, others.toSpliced(place, 0, key));
    setTaken(undefined);
  };
  const remove = () => {
    change(command.id, keys.toSpliced(place, 1));
  };
  const recorder = useHotkeyRecorder({
    validate: (key) =>
      (typeof key === "string" && isFree(key, platform)) ||
      `Press it with ${platform === "mac" ? "⌘, ⌃ or ⌥" : "Ctrl or Alt"}`,
    onReject: ({ message }) => {
      setRefused(message ?? "This key can't be used");
    },
    onRecord: (key) => {
      if (conflictsOf(command, key, bindings, platform).length === 0) {
        save(key);
      } else {
        setTaken(key);
      }
    },
    onClear: remove,
  });
  const record = (at: number) => {
    setPlace(at);
    setRefused(undefined);
    setTaken(undefined);
    recorder.startRecording();
  };
  const problems = keys.flatMap((key) => {
    const others = conflictsOf(command, key, bindings, platform);
    return [
      ...(others.length === 0 ? [] : [`${partsOf(key).join(" ")} is also used for ${listed(others)}.`]),
      ...(isOfTerminal(command, key, platform)
        ? [
            `In a terminal, ${partsOf(key).join(" ")} goes to the running program. Only shortcuts with Ctrl and Shift reach Loft.`,
          ]
        : []),
      // Beside another key it does no harm, and counts where Loft has a window of its own.
      ...(isKept(key, kept, platform) && shown.includes(key)
        ? [`Your browser may use ${partsOf(key).join(" ")} itself.`]
        : []),
    ];
  });
  const pill = (key: HotkeyChord, index: number) => (
    <Tip key={key} says="Change">
      <button
        type="button"
        aria-label={`Change ${partsOf(key).join(" ")} for ${command.title}`}
        className="inline-flex h-7 cursor-pointer items-center rounded-md border border-transparent px-1.5 outline-none hover:border-border/70 hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring"
        onClick={() => {
          record(index);
        }}
      >
        <Keys keys={partsOf(key)} />
      </button>
    </Tip>
  );
  const recording = (
    <button
      key="recording"
      type="button"
      className="inline-flex h-7 items-center rounded-md border border-ring px-2 text-xs text-muted-foreground outline-none"
      onClick={recorder.cancelRecording}
    >
      {refused ?? "Press keys… Esc cancels, ⌫ removes"}
    </button>
  );
  const pills = keys.map((key, index) => (recorder.isRecording && index === place ? recording : pill(key, index)));
  return (
    <SettingsRow
      id={command.id}
      title={command.title}
      words={shown.map((key) => `${partsOf(key).join("+")} ${partsOf(key).join("")}`).join(" ")}
      {...(command.where === undefined ? {} : { description: WHERE[command.where] })}
      onReset={
        changed[command.id] === undefined
          ? undefined
          : () => {
              change(command.id, undefined);
            }
      }
      control={
        <div className="group/keys flex flex-wrap items-center justify-end gap-1">
          {problems.length > 0 && <Problems>{problems.join(" ")}</Problems>}
          {pills}
          {recorder.isRecording && place === keys.length && recording}
          {keys.length === 0 && !recorder.isRecording && (
            <Button
              size="xs"
              variant="ghost-muted"
              aria-label={`Set a key for ${command.title}`}
              onClick={() => {
                record(0);
              }}
            >
              Unassigned
            </Button>
          )}
          {keys.length > 0 && (
            <MenuButton
              entries={[
                {
                  label: "Add another key",
                  onSelect: () => {
                    record(keys.length);
                  },
                },
                {
                  label: "Unassign",
                  destructive: true,
                  onSelect: () => {
                    change(command.id, []);
                  },
                },
              ]}
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${command.title}`} />}
            >
              <EllipsisIcon />
            </MenuButton>
          )}
        </div>
      }
    >
      {taken === undefined ? undefined : (
        <div role="alert" className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          <TriangleAlertIcon aria-hidden className="size-3.5 text-warning" />
          <span className="flex-1">
            {partsOf(taken).join(" ")} is already used for {listed(conflictsOf(command, taken, bindings, platform))}. If
            both apply, this one wins.
          </span>
          <Button
            size="xs"
            onClick={() => {
              save(taken);
            }}
          >
            Use anyway
          </Button>
          <Button
            size="xs"
            variant="ghost-muted"
            onClick={() => {
              setTaken(undefined);
            }}
          >
            Cancel
          </Button>
        </div>
      )}
    </SettingsRow>
  );
}

const Problems = ({ children }: { readonly children: string }) => (
  <Tip says={children}>
    <button
      type="button"
      aria-label={children}
      className="inline-flex size-6 items-center justify-center rounded-sm text-warning outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <TriangleAlertIcon className="size-3.5" />
    </button>
  </Tip>
);
