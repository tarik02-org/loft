import { useBranch } from "@loft/client/queries/together";
import { Sheet } from "@loft/ui/Sheet";
import { useNow } from "@loft/ui/useNow";
import { MessagesSquareIcon } from "lucide-react";
import { useState } from "react";

import { useProjectAlone } from "#/components/dock/DockContext.tsx";
import { ProjectThreads } from "#/components/projects/ProjectThreads.tsx";

/** Over a new thread on a phone: the way to the others of its project, which the title of a thread leads to. */
export function ThreadsButton() {
  const now = useNow();
  const branch = useBranch(useProjectAlone().id, now);
  const [isOpen, setIsOpen] = useState(false);
  if (branch === undefined) {
    return null;
  }
  const label = `All threads of ${branch.project.name}`;
  const close = () => {
    setIsOpen(false);
  };
  return (
    <>
      <button
        type="button"
        aria-label={label}
        aria-haspopup="dialog"
        aria-expanded={isOpen}
        className="flex size-11 cursor-pointer items-center justify-center rounded-(--control-radius) text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring active:bg-accent [&_svg]:size-5"
        onClick={() => {
          setIsOpen(true);
        }}
      >
        <MessagesSquareIcon aria-hidden />
      </button>
      <Sheet open={isOpen} label={label} onOpenChange={setIsOpen}>
        <div className="px-2">
          <ProjectThreads branch={branch} now={now} at={undefined} replaces onDone={close} />
        </div>
      </Sheet>
    </>
  );
}
