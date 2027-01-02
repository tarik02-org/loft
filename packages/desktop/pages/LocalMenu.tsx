import { useRuntime, useStart } from "@loft/plugin/host/runtime";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { Menu, MenuItem, MenuItemLabel, MenuPopup, MenuSeparator, MenuTrigger } from "@loft/ui/menu";
import { useQuery } from "@tanstack/react-query";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { EllipsisIcon, PlayIcon, RotateCwIcon, SquareIcon, TerminalIcon, Trash2Icon, XIcon } from "lucide-react";
import { useState } from "react";

import { DeleteLocal, LookAtLocal, RunLocal } from "../src/contract.ts";
import type { LocalState } from "../src/contract.ts";
import { workingWords } from "../src/workingWords.ts";
import { useShowLog } from "./LocalPage.tsx";
import { askShell } from "./shell.ts";

class NotDeleted extends Schema.TaggedError<NotDeleted>()("NotDeleted", { message: Schema.String }) {}

const NO_ANSWER = new NotDeleted({ message: "The app isn't responding. Quit it and open it again" });

const deleteLocal = askShell(DeleteLocal, null).pipe(
  Effect.catchTag("ShellSilent", () => Effect.fail(NO_ANSWER)),
  Effect.flatMap((problem) => (problem === null ? Effect.void : Effect.fail(new NotDeleted({ message: problem })))),
);

/** Whether the person has it do something that is to end first. */
export const isMoving = (state: LocalState) => state === "stopping" || state === "restarting" || state === "deleting";

interface DeleteDialogProps {
  readonly onClose: () => void;
}

function DeleteDialog({ onClose }: DeleteDialogProps) {
  const runtime = useRuntime();
  const { data, isPending, error, refetch } = useQuery({
    queryKey: ["local"],
    queryFn: () => runtime.runPromise(Effect.catchTag(askShell(LookAtLocal, null), "ShellSilent", () => NO_ANSWER)),
    gcTime: 0,
    retry: false,
  });
  const agents = data?.agents ?? 0;

  return (
    <ConfirmDialog
      title="Delete the data of Loft on this computer?"
      description="Your threads, settings, credentials and all files that Loft keeps are deleted for good. The folders of your projects stay."
      action="Delete data"
      first={{ isPending, error, refetch }}
      onConfirm={() => runtime.runPromise(deleteLocal)}
      onClose={onClose}
    >
      {typeof data?.data === "string" && (
        <p className="font-mono text-xs break-all text-muted-foreground">{data.data}</p>
      )}
      {agents > 0 && <p className="text-sm">{workingWords(agents, "be stopped")}</p>}
    </ConfirmDialog>
  );
}

type Asked =
  | { readonly about: "remove" }
  | { readonly about: "delete" }
  | { readonly about: "stop"; readonly agents: number };

interface LocalMenuProps {
  readonly state: LocalState;
  readonly isDisabled: boolean;
  readonly onRemove: () => Promise<void>;
}

/** What can be done with the server on this computer. */
export function LocalMenu({ state, isDisabled, onRemove }: LocalMenuProps) {
  const start = useStart();
  const showLog = useShowLog();
  const [asked, setAsked] = useState<Asked>();
  const close = () => {
    setAsked(undefined);
  };

  const run = (action: "start" | "stop" | "restart") => {
    start(Effect.ignore(askShell(RunLocal, action)));
  };
  const stop = () => {
    askShell(LookAtLocal, null).pipe(
      Effect.map(({ agents }) => {
        if (agents === 0) {
          run("stop");
        } else {
          setAsked({ about: "stop", agents });
        }
      }),
      Effect.ignore,
      start,
    );
  };

  return (
    <>
      <Menu>
        <MenuTrigger
          disabled={isDisabled || isMoving(state)}
          render={
            <Button
              variant="ghost-muted"
              size="icon-sm"
              aria-label="Manage Loft on this computer"
              className="opacity-50 transition-opacity group-hover:opacity-100 group-focus-within:opacity-100"
            />
          }
        >
          <EllipsisIcon aria-hidden />
        </MenuTrigger>
        <MenuPopup align="end">
          {state === "stopped" && (
            <MenuItem onClick={() => run("start")}>
              <PlayIcon aria-hidden />
              <MenuItemLabel>Start</MenuItemLabel>
            </MenuItem>
          )}
          {state !== "stopped" && state !== "none" && (
            <>
              <MenuItem onClick={stop}>
                <SquareIcon aria-hidden />
                <MenuItemLabel>Stop</MenuItemLabel>
              </MenuItem>
              <MenuItem onClick={() => run("restart")}>
                <RotateCwIcon aria-hidden />
                <MenuItemLabel>Restart</MenuItemLabel>
              </MenuItem>
            </>
          )}
          {state !== "none" && (
            <>
              <MenuItem onClick={showLog.onAct}>
                <TerminalIcon aria-hidden />
                <MenuItemLabel>Show log</MenuItemLabel>
              </MenuItem>
              <MenuSeparator />
            </>
          )}
          <MenuItem onClick={() => setAsked({ about: "remove" })}>
            <XIcon aria-hidden />
            <MenuItemLabel>Remove from this computer…</MenuItemLabel>
          </MenuItem>
          <MenuItem variant="destructive" onClick={() => setAsked({ about: "delete" })}>
            <Trash2Icon aria-hidden />
            <MenuItemLabel>Delete data…</MenuItemLabel>
          </MenuItem>
        </MenuPopup>
      </Menu>

      <DialogPresence>
        {asked === undefined ? undefined : asked.about === "delete" ? (
          <DeleteDialog onClose={close} />
        ) : asked.about === "remove" ? (
          <ConfirmDialog
            title="Remove Loft from this computer?"
            description="Loft stops, and running agents with it. Your threads, settings and credentials stay on this computer, and are back if you use Loft here again."
            action="Remove"
            onConfirm={onRemove}
            onClose={close}
          />
        ) : (
          <ConfirmDialog
            title="Stop Loft on this computer?"
            description={workingWords(asked.agents, "continue when you start Loft again")}
            action="Stop"
            onConfirm={() => Effect.sync(() => run("stop"))}
            onClose={close}
          />
        )}
      </DialogPresence>
    </>
  );
}
