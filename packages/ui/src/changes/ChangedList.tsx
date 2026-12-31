import type { ChangedFile } from "@loft/domain/Repository";
import * as PosixPath from "@loft/utils/PosixPath";

import { linesOf } from "@loft/domain/changes";
import type { Loaded } from "@loft/domain/changes";
import { DiffStat } from "#/changes/DiffStat.tsx";

interface ChangedListProps {
  readonly files: ReadonlyArray<ChangedFile>;
  readonly loaded: ReadonlyMap<string, Loaded>;
  readonly onSelect: (path: string) => void;
}

/** The changed files one below the other, for a finger. */
export const ChangedList = ({ files, loaded, onSelect }: ChangedListProps) => (
  <ul aria-label="Changed files" className="px-2">
    {files.map((file) => {
      const { path } = file;
      const name = PosixPath.name(path);
      const lines = linesOf(file, loaded.get(path));
      return (
        <li key={path}>
          <button
            type="button"
            className="flex min-h-13 w-full cursor-pointer items-center gap-3 rounded-(--control-radius) px-3 py-1.5 text-start outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent"
            onClick={() => {
              onSelect(path);
            }}
          >
            <span className="min-w-0 flex-1">
              <span className="block truncate text-base">{name}</span>
              {name !== path && (
                <span className="block truncate text-xs text-faint-foreground">
                  {path.slice(0, path.length - name.length - 1)}
                </span>
              )}
            </span>
            {lines !== undefined && <DiffStat {...lines} inline className="shrink-0 text-sm" />}
          </button>
        </li>
      );
    })}
  </ul>
);
