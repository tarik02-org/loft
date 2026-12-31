import { takeOut } from "@loft/client/queries/credentials";
import type { TakenOut } from "@loft/client/queries/credentials";
import { Button } from "@loft/ui/button";
import { Modal, ModalView } from "@loft/ui/dialogs";
import { CopyButton } from "@loft/ui/parts";
import { answered } from "@loft/utils/answering";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { ProofForm } from "#/components/settings/ProofForm.tsx";
import { useValueForNow } from "#/components/settings/keychain/hidden.ts";
import type { Hidden } from "#/components/settings/keychain/hidden.ts";
import { ValueText } from "#/components/settings/keychain/ValueText.tsx";

interface TakeOutDialogProps {
  readonly hidden: Hidden;
  /** What it is: `password of loft/github`. */
  readonly called: string;
  /** What the person has pressed. */
  readonly wish: "Show" | "Copy";
  readonly description?: string;
  /** Hears of it as it comes. Answers whether it shows the value itself, and this is over. */
  readonly onTaken?: (taken: TakenOut) => boolean;
  readonly onClose: () => void;
}

/** Lets the person have what they may never have seen, once they have shown that it is them. */
export function TakeOutDialog({ hidden, called, wish, description, onTaken, onClose }: TakeOutDialogProps) {
  const { value, keep } = useValueForNow(onClose);
  const [isShown, setShown] = useState(wish === "Show");
  return (
    <Modal onClose={onClose}>
      {value === undefined ? (
        <ProofForm
          title={`${wish} the ${called}`}
          {...(description === undefined ? {} : { description })}
          action="Continue"
          onProof={(proof) =>
            answered(
              Effect.map(takeOut({ ...hidden, proof }), (taken) => {
                if (onTaken?.(taken) === true) {
                  onClose();
                } else {
                  keep(taken);
                }
              }),
            )
          }
          // What was taken is shown in its place.
          onSaved={() => undefined}
          onCancel={onClose}
        />
      ) : (
        <ModalView
          title={`${called.charAt(0).toUpperCase()}${called.slice(1)}`}
          closing="Done"
          actions={
            <>
              <Button
                variant="outline"
                onClick={() => {
                  setShown(!isShown);
                }}
              >
                {isShown ? "Hide" : "Show"}
              </Button>
              {/* A browser lets a page write to the clipboard only right after a press. */}
              <CopyButton text={value} label="Copy" words="Copy" size="default" variant="default" />
            </>
          }
          onClose={onClose}
        >
          <div className="rounded-lg border bg-code px-3 py-2">
            <ValueText value={isShown ? value : undefined} />
          </div>
        </ModalView>
      )}
    </Modal>
  );
}
