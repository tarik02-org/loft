import type { SkillFile } from "@loft/domain/Skill";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import * as FileSize from "@loft/utils/FileSize";
import * as Plural from "@loft/utils/Plural";
import { ListTreeIcon } from "lucide-react";
import { useState } from "react";

import { isProgram } from "#/components/skills/skillFiles.ts";

interface FilesButtonProps {
  readonly files: ReadonlyArray<SkillFile>;
  readonly current: SkillFile | undefined;
  readonly onSelect: (path: string) => void;
}

/** Has the files of a skill come from below, where one of them takes all of the width. */
export function FilesButton({ files, current, onSelect }: FilesButtonProps) {
  const [isOpen, setIsOpen] = useState(false);
  const count = Plural.count(files.length, "file");
  return (
    <>
      <Button
        variant="secondary"
        className="ms-auto"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <ListTreeIcon />
        {count}
      </Button>
      <Sheet open={isOpen} label="Files" onOpenChange={setIsOpen}>
        <h2 className="px-5 pb-2 text-lg font-semibold">{count}</h2>
        <ul aria-label="Files" className="px-2">
          {files.map((file) => (
            <li key={file.path}>
              <button
                type="button"
                aria-current={file === current}
                className="flex min-h-12 w-full cursor-pointer items-center gap-3 rounded-(--control-radius) px-3 py-1.5 text-start text-base outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset active:bg-accent aria-[current=true]:bg-chosen"
                onClick={() => {
                  onSelect(file.path);
                  setIsOpen(false);
                }}
              >
                <span className="min-w-0 flex-1 wrap-anywhere">{file.path}</span>
                <span className="shrink-0 text-sm text-faint-foreground tabular-nums">
                  {isProgram(file) ? "runs" : FileSize.say(file.size)}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Sheet>
    </>
  );
}
