import * as Schema from "effect/Schema";
import { orTell } from "@loft/plugin/client/tell";
import { useStart } from "@loft/plugin/client/start";
import * as Effect from "effect/Effect";
import type { ShellTaken } from "@loft/domain/Shell";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { XIcon } from "lucide-react";
import { useState } from "react";

import { host } from "#/host/here.ts";

const SILENT: ShellTaken = { _tag: "NotTaken", why: "The app isn't responding" };

class NotTaken extends Schema.TaggedError<NotTaken>()("NotTaken", { message: Schema.String }) {}

const takeBack = (path: string, mayEnd: boolean) =>
  Effect.promise(() => host.computer?.takeBack?.(path, mayEnd).catch(() => SILENT) ?? Promise.resolve(SILENT)).pipe(
    Effect.tap((taken) => (taken._tag === "NotTaken" ? new NotTaken({ message: taken.why }) : Effect.void)),
  );

/** Takes from agents what was dropped into a conversation from this computer. */
export function TakeAway({ name, path }: { readonly name: string; readonly path: string }) {
  const [isBusy, setIsBusy] = useState(false);
  /** How many commands that would end, once it is known. */
  const [ends, setEnds] = useState<number>();
  const start = useStart();
  const press = () => {
    setIsBusy(true);
    start(
      takeBack(path, false).pipe(
        Effect.map((taken) => {
          if (taken._tag === "WouldEnd") {
            setEnds(taken.commands);
          }
        }),
        orTell(`Couldn't stop sharing ${name}`),
        Effect.ensuring(
          Effect.sync(() => {
            setIsBusy(false);
          }),
        ),
      ),
    );
  };
  return (
    <>
      <Button
        size="icon-xs"
        variant="ghost-muted"
        aria-label={`Stop sharing ${name}`}
        title="Stop sharing"
        disabled={isBusy}
        onClick={press}
      >
        <XIcon />
      </Button>
      <DialogPresence>
        {ends === undefined ? undefined : (
          <ConfirmDialog
            title={`Stop sharing ${name}?`}
            description={`This stops ${ends} ${ends === 1 ? "command" : "commands"} that agents are running on this computer.`}
            action="Stop sharing"
            onConfirm={() => takeBack(path, true)}
            onClose={() => {
              setEnds(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
