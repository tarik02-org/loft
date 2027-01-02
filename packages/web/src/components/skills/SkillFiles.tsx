import { MANIFEST } from "@loft/domain/Skill";
import type { SkillFile } from "@loft/domain/Skill";
import { Button } from "@loft/ui/button";
import { Input } from "@loft/ui/input";
import { PlusIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { isProgram } from "#/components/skills/skillFiles.ts";

/** What can be done to the files of one's own skill. */
export interface FileChanging {
  readonly onAdd: (path: string) => void;
  readonly onRemove: (path: string) => void;
}

interface SkillFilesProps {
  readonly files: ReadonlyArray<SkillFile>;
  readonly current: SkillFile | undefined;
  readonly onSelect: (path: string) => void;
  readonly changing?: FileChanging | undefined;
}

const folderIn = (path: string) => path.slice(0, path.lastIndexOf("/") + 1);

/** The files of a skill by their folders: what an agent reads first stands first. */
export function SkillFiles({ files, current, onSelect, changing }: SkillFilesProps) {
  const sorted = files.toSorted(
    (one, other) =>
      Number(other.path === MANIFEST) - Number(one.path === MANIFEST) ||
      folderIn(one.path).localeCompare(folderIn(other.path)) ||
      one.path.localeCompare(other.path),
  );
  return (
    <div className="grid content-start gap-px">
      {[...Map.groupBy(sorted, ({ path }) => folderIn(path))].map(([folder, those]) => (
        <div key={folder} className="grid gap-px">
          {folder !== "" && (
            <p className="truncate px-2 pt-2.5 pb-0.5 text-xs text-faint-foreground max-md:px-3 max-md:text-sm">
              {folder.slice(0, -1)}
            </p>
          )}
          <ul aria-label={folder === "" ? "Files" : `Files in ${folder.slice(0, -1)}`} className="grid gap-px">
            {those.map((file) => (
              <li
                key={file.path}
                className="group/file flex items-center rounded-(--control-radius) hover:bg-accent/60 has-aria-[current=true]:bg-chosen"
              >
                <button
                  type="button"
                  aria-label={file.path}
                  aria-current={file === current}
                  className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-(--control-radius) px-2 py-1 text-start text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset max-md:min-h-12 max-md:px-3 max-md:text-base"
                  onClick={() => {
                    onSelect(file.path);
                  }}
                >
                  <span className="min-w-0 flex-1 truncate">{file.path.slice(folder.length)}</span>
                  {isProgram(file) && <span className="shrink-0 text-xs text-faint-foreground">runs</span>}
                </button>
                {changing !== undefined && file.path !== MANIFEST && (
                  <Button
                    size="icon-xs"
                    variant="ghost-muted"
                    aria-label={`Remove ${file.path}`}
                    title="Remove"
                    className="me-1 pointer-fine:not-group-focus-within/file:not-group-hover/file:opacity-0"
                    onClick={() => {
                      changing.onRemove(file.path);
                    }}
                  >
                    <Trash2Icon />
                  </Button>
                )}
              </li>
            ))}
          </ul>
        </div>
      ))}
      {changing !== undefined && <NewFile files={files} onAdd={changing.onAdd} />}
    </div>
  );
}

function NewFile({ files, onAdd }: Pick<SkillFilesProps, "files"> & Pick<FileChanging, "onAdd">) {
  const [typed, setTyped] = useState<string>();
  const path = typed?.trim().replace(/^\/+/, "") ?? "";
  const add = () => {
    if (path !== "" && !files.some((file) => file.path === path)) {
      onAdd(path);
      setTyped(undefined);
    }
  };
  return typed === undefined ? (
    <Button
      size="sm"
      variant="ghost-muted"
      className="mt-1 justify-start px-2 max-md:px-3"
      onClick={() => {
        setTyped("");
      }}
    >
      <PlusIcon />
      Add file
    </Button>
  ) : (
    <div className="mt-1 flex items-center gap-1">
      <Input
        autoFocus
        size="sm"
        aria-label="Path of a new file"
        placeholder="scripts/run.sh"
        className="min-w-0 flex-1"
        value={typed}
        onChange={({ currentTarget }) => {
          setTyped(currentTarget.value);
        }}
        onBlur={() => {
          if (path === "") {
            setTyped(undefined);
          }
        }}
        onKeyDown={(event) => {
          if (event.key === "Enter") {
            add();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            setTyped(undefined);
          }
        }}
      />
      <Button size="sm" variant="outline" disabled={path === ""} onClick={add}>
        Add
      </Button>
    </div>
  );
}
