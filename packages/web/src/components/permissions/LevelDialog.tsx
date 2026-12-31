import { useSaveLevel } from "@loft/client/queries/levels";
import { useLevels } from "@loft/client/queries/lists";
import { useGeneralSettings } from "@loft/client/queries/settings";
import { BUILT_IN, levelNamed } from "@loft/domain/Level";
import type { Level } from "@loft/domain/Level";
import { USUAL_LEVEL } from "@loft/domain/LevelId";
import type { LevelId } from "@loft/domain/LevelId";
import { withSaid } from "@loft/domain/SettingsChange";
import { FormDialog, ViewDialog } from "@loft/ui/dialogs";
import { SwitchField } from "@loft/ui/fields";
import { useState } from "react";

import { LinesShown } from "#/components/permissions/Lines.tsx";
import { LinesDialog } from "#/components/permissions/LinesDialog.tsx";

export const isBuiltIn = ({ id }: Pick<Level, "id">) => BUILT_IN.some((one) => one.id === id);

/** The one that threads have without one of their own. */
export function useUsualLevel(): LevelId {
  const { shown } = useGeneralSettings();
  return levelNamed(useLevels(), shown.level ?? USUAL_LEVEL).id;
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
  const { shown, changed } = useGeneralSettings();
  const wasUsual = useUsualLevel() === level?.id;
  const [isUsual, setIsUsual] = useState(wasUsual);
  const save = useSaveLevel();
  const sayUsual = (id: LevelId): Promise<unknown> =>
    isUsual === wasUsual ? Promise.resolve() : changed(withSaid(shown, { level: isUsual ? id : undefined }));
  const usual = <SwitchField label="Default for new threads" checked={isUsual} onChange={setIsUsual} />;
  if (level === undefined || !isBuiltIn(level)) {
    return (
      <LinesDialog
        title={level?.name ?? "New level"}
        from={level ?? (like && { ...like, name: `${like.name} 2` })}
        onSave={(wanted) => save.mutateAsync({ level, wanted }).then(({ id }) => sayUsual(id))}
        onClose={onClose}
      >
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
