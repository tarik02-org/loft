import { useShortcuts } from "@loft/client/commands/context";
import { listedNow, useCommands } from "@loft/client/commands/offers";
import { isBack, isNews, standingOf } from "@loft/client/projects/threadList";
import { useOfWork } from "@loft/client/queries/together";
import { DialogPresence } from "@loft/ui/dialogs";
import { holdKeys, letKeyboardGo } from "@loft/ui/standIn";
import { useNow } from "@loft/ui/useNow";
import { useEffect, useState } from "react";

import { SystemMenu } from "#/components/menu/SystemMenu.tsx";
import { ThreadCommands } from "#/components/commands/ThreadCommands.tsx";
import { RowCommands } from "#/components/sidebar/RowCommands.tsx";
import { ZoneCommands } from "#/components/zones/ZoneCommands.tsx";
import { SearchDialog } from "#/components/kit/laterDialogs.ts";
import type { SearchDialogProps } from "#/components/search/SearchDialog.tsx";
import { host } from "#/host/here.ts";

/** What is there on every page, whatever is around that: the search, the ways between threads, and how many wait. */
export function Everywhere() {
  const now = useNow();
  const { commands } = useShortcuts();
  /** While the search is open: what could be done as it was opened, and whether only that is looked for at first. */
  const [opened, setOpened] = useState<Pick<SearchDialogProps, "commands" | "isForCommands">>();
  const searching = opened !== undefined;
  const open = (isForCommands: boolean) => () => {
    if (!searching) {
      holdKeys("Search threads");
    }
    setOpened(searching ? undefined : { commands: listedNow(commands), isForCommands });
  };
  useCommands({ "search.open": open(false), "commands.open": open(true) }, { isInDialog: searching });
  // It may be closed before it has come.
  useEffect(() => (searching ? letKeyboardGo : undefined), [searching]);
  useCommands({ "server.other": host.askForServer });
  const unread = useOfWork(({ projects, requests, threads, waits }) => {
    const back = projects.filter((project) => isBack(project, now)).length;
    const { awaited, waiting } = standingOf(threads, requests, waits);
    const asking = new Set(waiting);
    return threads.filter((thread) => isNews(awaited, thread) || asking.has(thread.id)).length + back;
  });
  useEffect(() => {
    host.showUnread(unread);
  }, [unread]);
  return (
    <>
      <ThreadCommands />
      <ZoneCommands />
      <RowCommands />
      <SystemMenu />
      <DialogPresence>
        {opened === undefined ? undefined : (
          <SearchDialog
            {...opened}
            onClose={() => {
              setOpened(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
