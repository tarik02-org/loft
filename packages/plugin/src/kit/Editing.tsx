import type { EditedText } from "@loft/domain/FilePlace";
import { CompareDialog } from "@loft/ui/CompareDialog";
import { UnsavedDialog } from "@loft/ui/UnsavedDialog";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { cn } from "@loft/ui/utils";
import type { ReactNode } from "react";

import { SHOWN_HERE } from "../client/change.ts";
import type { Editing, Saving } from "../client/editing.ts";
import { OtherDraft } from "./OtherDraft.tsx";

interface LineProps {
  readonly isError?: boolean;
  /** What a person can do about it. */
  readonly action?: ReactNode;
  readonly children: string;
}

const Line = ({ isError = false, action, children }: LineProps) => (
  <div
    role="status"
    className={cn(
      "flex shrink-0 items-center gap-2 border-t border-border/60 px-3 py-1.5 text-xs wrap-anywhere",
      isError ? "text-error-foreground" : "text-muted-foreground",
    )}
  >
    {children}
    {action}
  </div>
);

interface EditingLinesProps {
  /** The name of the draft. */
  readonly name: string;
  readonly path: string;
  readonly editing: Editing;
  /** Whether the file is not there any more. */
  readonly isGone: boolean;
  /** Why it can only be read. */
  readonly whyNot: string | undefined;
  /** What a person can do about an error. */
  readonly offer?: (error: Error) => ReactNode;
}

/** What is said of a text while a person changes it. It is below that, which stays where it is as they come and go. */
export function EditingLines({ name, path, editing, isGone, whyNot, offer }: EditingLinesProps) {
  const { text, there, isChanged, isBehind, isComparing, isSaving, error } = editing;
  return (
    <>
      <OtherDraft names={[name]} />
      {isChanged && isGone ? (
        <Line>This file no longer exists. Saving creates it again.</Line>
      ) : (
        isBehind && (
          <Line
            action={
              <Button size="xs" variant="outline" onClick={editing.save}>
                Compare
              </Button>
            }
          >
            This file was changed elsewhere.
          </Line>
        )
      )}
      {error !== null && !isComparing && (
        <Line isError action={offer?.(error)}>
          {error.message}
        </Line>
      )}
      {whyNot !== undefined && <Line>{whyNot}</Line>}
      <DialogPresence>
        {isComparing && typeof there === "string" && text !== undefined ? (
          <CompareDialog
            path={path}
            theirs={there}
            mine={text}
            isSaving={isSaving}
            error={error}
            onTakeTheirs={editing.discard}
            onSaveMine={editing.saveOver}
            onClose={editing.decideLater}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}

export interface AskToSaveProps {
  readonly path: string;
  readonly draft: EditedText;
  readonly saving: Pick<Saving, "mutate" | "error" | "isPending">;
  /** Closes the tab. What was not saved is let go of. */
  readonly onDone: () => void;
  readonly onClose: () => void;
}

/** Asks before a tab is closed whose file is not saved. */
export function AskToSave({ path, draft, saving, onDone, onClose }: AskToSaveProps) {
  const done = () => {
    onDone();
    onClose();
  };
  return (
    <UnsavedDialog
      path={path}
      error={saving.error}
      isSaving={saving.isPending}
      onSave={() => {
        saving.mutate(draft, { failed: SHOWN_HERE, onSuccess: done });
      }}
      onDiscard={done}
      onClose={onClose}
    />
  );
}
