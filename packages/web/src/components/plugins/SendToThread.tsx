import { addMention } from "@loft/client/drafts/beginAbout";
import type { About } from "@loft/client/drafts/beginAbout";
import { openIn, treesOf } from "@loft/client/projects/threadList";
import { useOfWork } from "@loft/client/queries/together";
import { isIn } from "@loft/domain/Zones";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { Button } from "@loft/ui/button";
import { ViewDialog } from "@loft/ui/dialogs";
import { useNow } from "@loft/ui/useNow";
import { SquarePenIcon } from "lucide-react";
import { useEffect, useRef } from "react";

import { WhereList } from "#/components/projects/WhereList.tsx";
import { threadTabId } from "#/dock/opening.ts";

interface SendToThreadProps extends About {
  readonly onClose: () => void;
}

export function SendToThread({ mention, zones, onClose }: SendToThreadProps) {
  const start = useStart();
  const goTo = useGoTo();
  const now = useNow();
  const { threads, projects } = useOfWork((known) => ({
    projects: known.projects,
    threads: openIn(treesOf(known, now).open)
      .filter(({ project, isSettled }) => !isSettled && (zones === undefined || isIn(zones, project.zoneId)))
      .flatMap((branch) => branch.threads),
  }));

  // Returning focus to the menu button would bring the issue tab back in front of the thread.
  const afterClose = useRef<() => void>(undefined);
  useEffect(() => () => afterClose.current?.(), []);

  return (
    <ViewDialog
      title="Send to thread"
      actions={
        <Button
          variant="outline"
          onClick={() => {
            afterClose.current = () => start(goTo.newThread(mention, zones));
            onClose();
          }}
        >
          <SquarePenIcon />
          New thread
        </Button>
      }
      onClose={onClose}
    >
      <div className="min-w-0 overflow-hidden rounded-xl border border-border/60 bg-card">
        <WhereList
          label="Find a thread"
          value={undefined}
          threads={threads}
          projects={[]}
          all={projects}
          headings={[["thread", "Threads"]]}
          onPick={({ id }) => {
            const thread = threads.find((one) => one.id === id);
            if (thread !== undefined) {
              addMention(thread, threadTabId(thread.id), mention);
              afterClose.current = () => start(goTo.thread(thread.id));
              onClose();
            }
          }}
        />
      </div>
    </ViewDialog>
  );
}
