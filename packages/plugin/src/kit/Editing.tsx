import type { EditedText } from "@loft/domain/FilePlace";
import { CompareDialog } from "@loft/ui/CompareDialog";
import { UnsavedDialog } from "@loft/ui/UnsavedDialog";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { TabLine } from "@loft/ui/layout";
import type { ReactNode } from "react";

import { SHOWN_HERE } from "../client/change.ts";
import type { Editing, Saving } from "../client/editing.ts";
import { OtherDraft } from "./OtherDraft.tsx";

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
        <TabLine>This file no longer exists. Saving creates it again.</TabLine>
      ) : (
        isBehind && (
          <TabLine
            action={
              <Button size="xs" variant="outline" onClick={editing.save}>
                Compare
              </Button>
            }
          >
            This file was changed elsewhere.
          </TabLine>
        )
      )}
      {error !== null && !isComparing && (
        <TabLine isError action={offer?.(error)}>
          {error.message}
        </TabLine>
      )}
      {whyNot !== undefined && <TabLine>{whyNot}</TabLine>}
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
