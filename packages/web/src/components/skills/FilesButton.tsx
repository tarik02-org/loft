import type { SkillFile } from "@loft/domain/Skill";
import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import * as Plural from "@loft/utils/Plural";
import { ListTreeIcon } from "lucide-react";
import { useState } from "react";

import { SkillFiles } from "#/components/skills/SkillFiles.tsx";
import type { FileChanging } from "#/components/skills/SkillFiles.tsx";

interface FilesButtonProps {
  readonly files: ReadonlyArray<SkillFile>;
  readonly current: SkillFile | undefined;
  readonly onSelect: (path: string) => void;
  readonly changing?: FileChanging | undefined;
}

/** Has the files of a skill come from below, where one of them takes all of the width. */
export function FilesButton({ files, current, onSelect, changing }: FilesButtonProps) {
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
        <div className="px-2">
          <SkillFiles
            files={files}
            current={current}
            onSelect={(path) => {
              onSelect(path);
              setIsOpen(false);
            }}
            changing={
              changing && {
                ...changing,
                onAdd: (path) => {
                  changing.onAdd(path);
                  setIsOpen(false);
                },
              }
            }
          />
        </div>
      </Sheet>
    </>
  );
}
