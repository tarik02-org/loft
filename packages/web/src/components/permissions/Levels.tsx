import { useRemoveLevel } from "@loft/client/queries/levels";
import { useLevels } from "@loft/client/queries/lists";
import { aboutLevel } from "@loft/client/settings/levelWords";
import { choosable } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import type { SettingsPart } from "@loft/domain/SettingsPart";
import { LevelIcon } from "@loft/ui/LevelIcon";
import { levelIcon } from "@loft/ui/levelSigns";
import { Things } from "@loft/ui/Things";
import { Badge } from "@loft/ui/badge";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { Labeled } from "@loft/ui/fields";
import { SectionSource } from "@loft/ui/settingsLayout";
import { Select } from "@loft/ui/select";
import { CopyIcon } from "lucide-react";
import { useState } from "react";

import { isBuiltIn, LevelDialog, useUsualLevel } from "#/components/permissions/LevelDialog.tsx";

/** How far agents can go: what came with Loft, then a person's own. */
export function Levels({ part }: { readonly part: SettingsPart }) {
  const { id: usual, from } = useUsualLevel();
  const [copied, setCopied] = useState<Level>();
  return (
    <>
      <Things
        {...part}
        empty=""
        things={choosable(useLevels())}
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
        entries={(level) => [
          {
            label: "Copy…",
            icon: CopyIcon,
            onSelect: () => {
              setCopied(level);
            },
          },
        ]}
        dialog={(level, onClose) => <LevelDialog level={level} onClose={onClose} />}
        isLasting={isBuiltIn}
        removes="Delete"
        removal={(level, onClose) => <RemoveLevelDialog level={level} onClose={onClose} />}
      />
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
  const others = choosable(useLevels()).filter(({ id }) => id !== level.id);
  const remove = useRemoveLevel();
  const [replacedBy, setReplacedBy] = useState<Level["id"]>("work");
  return (
    <FormDialog
      title={`Delete ${level.name}?`}
      action="Delete"
      isDestructive
      onClose={onClose}
      onSubmit={() => remove.mutateAsync({ levelId: level.id, replacedBy })}
    >
      <Labeled label="Use instead of it">
        <Select
          value={replacedBy}
          options={others.map(({ id, name }) => [id, name, <LevelIcon key={id} level={id} />] as const)}
          onChange={setReplacedBy}
        />
      </Labeled>
    </FormDialog>
  );
}
