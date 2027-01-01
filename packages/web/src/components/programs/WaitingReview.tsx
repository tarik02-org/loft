import { Button } from "@loft/ui/button";
import { DialogPresence, FormDialog } from "@loft/ui/dialogs";
import { text } from "@loft/ui/fields";
import { SettingsRow, SettingsSection } from "@loft/ui/settingsLayout";
import type { Answering } from "@loft/utils/answering";
import { useState } from "react";
import type { ComponentType, ReactNode } from "react";

import { called } from "#/components/programs/called.ts";

export interface ReviewProps<T> {
  readonly request: T;
  readonly onClose: () => void;
}

interface WaitingReviewProps<T> {
  readonly waiting: ReadonlyArray<T>;
  readonly idOf: (request: T) => string;
  readonly title: string;
  readonly description: string;
  readonly rowTitle: string;
  readonly dialog: ComponentType<ReviewProps<T>>;
}

export function WaitingReview<T extends { readonly code: string; readonly name: string }>(
  props: WaitingReviewProps<T>,
) {
  const { waiting, idOf, title, description, rowTitle, dialog: Dialog } = props;
  const [selected, select] = useState<T>();

  return (
    <>
      {waiting.length > 0 && (
        <SettingsSection id="waiting" title={title} description={description}>
          {waiting.map((request) => (
            <SettingsRow
              key={idOf(request)}
              id={null}
              title={rowTitle}
              description={`Shows the code ${request.code}. Calls itself ${called(request.name)}`}
              control={
                <Button size="xs" onClick={() => select(request)}>
                  Review…
                </Button>
              }
            />
          ))}
        </SettingsSection>
      )}
      <DialogPresence>
        {selected === undefined ? undefined : <Dialog request={selected} onClose={() => select(undefined)} />}
      </DialogPresence>
    </>
  );
}

interface ReviewDialogProps {
  readonly title: string;
  readonly code: string;
  readonly isDeclining: boolean;
  readonly onDecline: (options: { readonly failed: string; readonly onSuccess: () => void }) => void;
  readonly onAllow: (name: string) => Answering;
  readonly onClose: () => void;
  readonly children: ReactNode;
}

export function ReviewDialog({ title, code, isDeclining, onDecline, onAllow, onClose, children }: ReviewDialogProps) {
  const decline = () => {
    onDecline({ failed: "Couldn't decline the computer", onSuccess: onClose });
  };

  return (
    <FormDialog
      title={title}
      description="Allow it only if the computer in front of you shows the same code."
      action="Allow"
      refusal={
        <Button variant="destructive-outline" disabled={isDeclining} onClick={decline}>
          Decline
        </Button>
      }
      onSubmit={(form) => onAllow(text(form, "name"))}
      onClose={onClose}
    >
      <p aria-label="Code" className="font-mono text-2xl tracking-widest">
        {code}
      </p>
      {children}
    </FormDialog>
  );
}
