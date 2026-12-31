import { Note } from "@loft/ui/notes";

import type { ComputerSaved, ComputerShown } from "../src/contract.ts";

interface SavedNoteProps {
  readonly saved: ComputerSaved | undefined;
  /** What has not been done, if there is a problem. */
  readonly refused: string;
  readonly running: NonNullable<ComputerShown["now"]>["running"];
}

/** What came of saving, where the person has something to know or do. */
export function SavedNote({ saved, refused, running }: SavedNoteProps) {
  switch (saved?._tag) {
    case "Problem":
      return (
        <Note isFramed tone="bad" role="alert">
          <strong className="block font-semibold">{refused}</strong>
          <span className="whitespace-pre-line">{saved.words}</span>
        </Note>
      );
    case "Code":
      return (
        <Note isFramed tone="warning" role="alert">
          To finish, open Environments in Loft and connect the computer with the code{" "}
          <strong className="font-mono">{saved.code}</strong>
        </Note>
      );
    case "WouldEnd":
      return (
        <Note isFramed tone="warning" role="alert">
          Saving stops these running commands:{" "}
          {running.length === 0
            ? `${saved.commands} ${saved.commands === 1 ? "command" : "commands"}`
            : running.map(({ command, thread }) => (thread === "" ? command : `${command} (“${thread}”)`)).join(", ")}
        </Note>
      );
    case "Done":
    case undefined:
      return null;
  }
}
