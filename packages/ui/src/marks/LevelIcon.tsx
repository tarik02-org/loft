import type { Level } from "@loft/domain/Level";
import type { LevelId } from "@loft/domain/LevelId";

import { cn } from "#/base/utils.ts";
import { LEVEL_ICONS, signOf } from "#/marks/levelSigns.ts";
import type { MarkProps } from "#/marks/MakerMark.tsx";

/** Beside the name of a level. */
export function LevelIcon({ level, className }: MarkProps & { readonly level: LevelId }) {
  const Icon = LEVEL_ICONS[signOf(level)];
  return <Icon aria-hidden className={cn("size-3.5 shrink-0 text-muted-foreground", className)} />;
}

/** A field still names the chosen level when it is hidden from the list. */
export function LevelName({ level }: { readonly level: Level }) {
  return (
    <>
      <LevelIcon level={level.id} />
      <span className="min-w-0 flex-1 truncate">{level.name}</span>
    </>
  );
}
