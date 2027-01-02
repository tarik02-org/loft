import { useRemoveLevel } from "@loft/client/queries/levels";
import { useGeneralSettings } from "@loft/client/queries/settings";
import { useLevels, useSettings } from "@loft/client/queries/lists";
import { aboutLevel } from "@loft/client/settings/levelWords";
import { orderedLevels, visibleLevels } from "@loft/domain/LevelList";
import { SortableList } from "@loft/ui/dragging";
import { Problem } from "@loft/ui/notes";
import type { Level } from "@loft/domain/Level";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { levelIcon } from "@loft/ui/levelSigns";
import { Things } from "@loft/ui/Things";
import { Badge } from "@loft/ui/badge";
import { DialogPresence, FormDialog, STAYS, ViewDialog } from "@loft/ui/dialogs";
import { Labeled } from "@loft/ui/fields";
import { SectionSource } from "@loft/ui/settingsLayout";
import { Select } from "@loft/ui/select";
import { EyeIcon, EyeOffIcon, ArrowUpIcon, ArrowDownIcon, CopyIcon } from "lucide-react";
import { useState } from "react";

import { isBuiltIn, LevelDialog, useUsualLevel } from "#/components/permissions/LevelDialog.tsx";

export function Levels({ part }: { readonly part: SettingsPart }) {
  const { id: usual, from } = useUsualLevel();
  const { shown, change, problem } = useGeneralSettings();
  const [copied, setCopied] = useState<Level>();
  const made = useLevels();
  const all = orderedLevels(made, shown);
  const hidden = all.filter(({ id }) => shown.hiddenLevels?.includes(id));
  const visible = all.filter((level) => !hidden.includes(level));

  const move = (id: string, target: string) => {
    const ids = all.map((level) => level.id);
    const fromIndex = ids.findIndex((key) => key === id);
    const to = ids.findIndex((key) => key === target);
    const key = ids[fromIndex];
    if (key !== undefined && to >= 0) {
      change({ ...shown, levelOrder: ids.toSpliced(fromIndex, 1).toSpliced(to, 0, key) });
    }
  };

  const list = (items: ReadonlyArray<Level>, isHidden: boolean) => (
    <Things
      {...(isHidden ? { id: "hidden-levels", title: "Hidden", ways: [] } : part)}
      empty="No visible levels"
      things={items}
      isSortable={!isHidden && items.length > 1}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      iconOf={({ id }) => levelIcon(id)}
      detail={aboutLevel}
      state={({ id }) =>
        id === usual && (
          <>
            <SectionSource title="Default for new threads" from={from} />
            <Badge variant="secondary">Default</Badge>
          </>
        )
      }
      opens={(level) => (isBuiltIn(level) ? "look" : "change")}
      entries={(level) => {
        const at = items.indexOf(level);
        const above = items[at - 1];
        const below = items[at + 1];
        return [
          {
            label: "Copy…",
            icon: CopyIcon,
            onSelect: () => {
              setCopied(level);
            },
          },
          {
            label: isHidden ? "Show in pickers" : "Hide from pickers",
            icon: isHidden ? EyeIcon : EyeOffIcon,
            onSelect: () => {
              const ids = hidden.map((item) => item.id);
              change({ ...shown, hiddenLevels: isHidden ? ids.filter((id) => id !== level.id) : [...ids, level.id] });
            },
          },
          !isHidden &&
            above !== undefined && { label: "Move up", icon: ArrowUpIcon, onSelect: () => move(level.id, above.id) },
          !isHidden &&
            below !== undefined && {
              label: "Move down",
              icon: ArrowDownIcon,
              onSelect: () => move(level.id, below.id),
            },
        ];
      }}
      dialog={(level, onClose) => <LevelDialog level={level} onClose={onClose} />}
      isLasting={isBuiltIn}
      removes="Delete"
      removal={(level, onClose) => <RemoveLevelDialog level={level} onClose={onClose} />}
    />
  );

  return (
    <>
      <SortableList items={visible} idOf={(level) => level.id} onMove={(id, target) => move(id, target.id)}>
        {(items) => list(items, false)}
      </SortableList>
      {hidden.length > 0 && list(hidden, true)}
      <Problem error={problem} />
      <DialogPresence>
        {copied === undefined ? undefined : (
          <LevelDialog
            like={copied}
            onClose={() => {
              setCopied(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}

/** Things may name it that nobody sees here, such as an automation: so there is always another one in its place. */
function RemoveLevelDialog({ level, onClose }: { readonly level: Level; readonly onClose: () => void }) {
  const others = visibleLevels(useLevels(), useSettings()).filter(({ id }) => id !== level.id);
  const remove = useRemoveLevel();
  const [choice, setReplacedBy] = useState<Level["id"]>("work");
  const replacedBy = others.find(({ id }) => id === choice)?.id;
  if (others.length === 0) {
    return (
      <ViewDialog title={`Delete ${level.name}?`} onClose={onClose}>
        Show another level in pickers first to use it instead.
      </ViewDialog>
    );
  }
  return (
    <FormDialog
      title={`Delete ${level.name}?`}
      action="Delete"
      isDestructive
      onClose={onClose}
      onSubmit={() =>
        replacedBy === undefined ? Promise.resolve(STAYS) : remove.mutateAsync({ levelId: level.id, replacedBy })
      }
    >
      <Labeled label="Use instead of it">
        <Select
          required
          value={replacedBy ?? null}
          options={others.map(({ id, name }) => [id, name, <LevelIcon key={id} level={id} />] as const)}
          onChange={setReplacedBy}
        />
      </Labeled>
    </FormDialog>
  );
}
