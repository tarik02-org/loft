import { Button } from "@loft/ui/button";
import { Note } from "@loft/ui/notes";

import type { ComputerSaved, ComputerShown } from "../src/contract.ts";
import { SavedNote } from "./SavedNote.tsx";

interface ComputerFooterProps {
  readonly first: ComputerShown;
  readonly saved: ComputerSaved | undefined;
  /** What has not been done, if there is a problem. */
  readonly refused: string;
  readonly isBusy: boolean;
  readonly maySave: boolean;
  /** `mayEnd` once the person was told what ends. */
  readonly onSave: (mayEnd: boolean) => void;
  readonly onRemove: () => void;
}

/** What can be done with what was chosen, and right above it what there is to know of that. */
export function ComputerFooter({
  first: { server, now, openWay },
  saved,
  refused,
  isBusy,
  maySave,
  onSave,
  onRemove,
}: ComputerFooterProps) {
  const isOther = now !== null && now.server !== server;
  const mayEnd = saved?._tag === "WouldEnd";
  const add = openWay === null ? "Add" : "Add anyway";
  return (
    <footer className="sticky bottom-0 grid gap-3 border-t bg-muted px-6 py-4">
      {openWay !== null && saved === undefined && (
        <Note isFramed tone="warning">
          {openWay}.
        </Note>
      )}
      <SavedNote saved={saved} refused={refused} running={now?.running ?? []} />
      <div className="flex flex-wrap items-center justify-end gap-2">
        {now !== null && (
          <Button variant="destructive-outline" className="me-auto" disabled={isBusy} onClick={onRemove}>
            Remove…
          </Button>
        )}
        <Button
          variant="outline"
          onClick={() => {
            window.close();
          }}
        >
          {saved?._tag === "Code" ? "Close" : "Cancel"}
        </Button>
        {!isOther && saved?._tag !== "Code" && (
          <Button
            disabled={isBusy || !maySave}
            onClick={() => {
              onSave(mayEnd);
            }}
          >
            {mayEnd ? "Stop and save" : now === null ? add : "Save"}
          </Button>
        )}
      </div>
    </footer>
  );
}
