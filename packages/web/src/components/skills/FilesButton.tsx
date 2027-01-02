import { Sheet } from "@loft/ui/Sheet";
import { Button } from "@loft/ui/button";
import * as Plural from "@loft/utils/Plural";
import { ListTreeIcon } from "lucide-react";
import { useState } from "react";

import { SkillFiles } from "#/components/skills/SkillFiles.tsx";
import type { SkillFilesProps } from "#/components/skills/SkillFiles.tsx";

/** Has the files of a skill come from below, where one of them takes all of the width. */
export function FilesButton({ onSelect, ...props }: SkillFilesProps) {
  const [isOpen, setIsOpen] = useState(false);
  const count = Plural.count(props.files.length, "file");
  return (
    <>
      <Button
        variant="secondary"
        aria-label={count}
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <ListTreeIcon />
        {props.files.length}
      </Button>
      <Sheet open={isOpen} label="Files" onOpenChange={setIsOpen}>
        <h2 className="px-5 pb-2 text-lg font-semibold">{count}</h2>
        <SkillFiles
          {...props}
          onSelect={(path) => {
            onSelect(path);
            setIsOpen(false);
          }}
        />
      </Sheet>
    </>
  );
}
