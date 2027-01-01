import { useSaveLevel } from "@loft/client/queries/levels";
import { useLevels } from "@loft/client/queries/lists";
import { useGeneralSettings } from "@loft/client/queries/settings";
import { BUILT_IN, levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import { withSaid } from "@loft/domain/SettingsChange";
import { FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { Override, SectionSource } from "@loft/ui/settingsLayout";
import { SwitchField } from "@loft/ui/fields";
import { useState } from "react";

import { LinesShown } from "#/components/permissions/Lines.tsx";
import { LinesDialog } from "#/components/permissions/LinesDialog.tsx";

export const isBuiltIn = ({ id }: Pick<Level, "id">) => BUILT_IN.some((one) => one.id === id);

/** The one that threads have without one of their own. */
export function useUsualLevel() {
  const { shown, inherited, changed } = useGeneralSettings();
  const id = levelNamed(useLevels(), shown.level ?? inherited.level?.value ?? USUAL_LEVEL).id;
  const from = shown.level === undefined ? inherited.level?.source : undefined;
  return { id, from, shown, changed };
}

interface LevelDialogProps {
  /** A new one without it. */
  readonly level?: Level | undefined;
  /** What a new one begins as. */
  readonly like?: Level;
  readonly onClose: () => void;
}

/** One that came with Loft is only looked at, but it can become the usual one. */
export function LevelDialog({ level, like, onClose }: LevelDialogProps) {
  const { id: usualId, shown, changed, from } = useUsualLevel();
  const wasUsual = usualId === level?.id;
  const [isUsual, setIsUsual] = useState(wasUsual);
  const [hideOriginal, setHideOriginal] = useState(false);
  const save = useSaveLevel();
  const sayUsual = (id: Level["id"]): Promise<unknown> =>
    from?.enforced || isUsual === wasUsual
      ? Promise.resolve()
      : changed(withSaid(shown, { level: isUsual ? id : undefined }));
  const usual = (
    <>
      <SectionSource title="Default for new threads" from={from} />
      <Override from={from}>
        <SwitchField
          label={like ? "Make copy the default" : "Default for new threads"}
          hint={like && isUsual && !from?.enforced ? "Threads using the global default switch to the copy." : undefined}
          checked={from?.enforced ? wasUsual : isUsual}
          onChange={setIsUsual}
        />
      </Override>
    </>
  );
  if (level === undefined || !isBuiltIn(level)) {
    return (
      <LinesDialog
        title={like ? `Copy ${like.name}` : (level?.name ?? "New level")}
        from={level ?? (like && { ...like, name: `${like.name} 2` })}
        onSave={(wanted) =>
          level
            ? save.mutateAsync({ level, wanted }).then(({ id }) => sayUsual(id))
            : save.mutateAsync({
                level,
                wanted,
                ...(like && hideOriginal && { hideOriginal: like.id }),
                ...(isUsual && !from?.enforced && { makeDefault: true }),
              })
        }
        onClose={onClose}
      >
        {like && !shown.hiddenLevels?.includes(like.id) && (
          <SwitchField label="Hide original from pickers" checked={hideOriginal} onChange={setHideOriginal} />
        )}
        {usual}
      </LinesDialog>
    );
  }
  // There has to be one, and without another it is this.
  return level.id === USUAL_LEVEL && wasUsual ? (
    <ViewDialog title={level.name} onClose={onClose}>
      <LinesShown lines={level.lines} />
    </ViewDialog>
  ) : (
    <FormDialog title={level.name} onClose={onClose} onSubmit={() => sayUsual(level.id)}>
      <LinesShown lines={level.lines} />
      {usual}
    </FormDialog>
  );
}
