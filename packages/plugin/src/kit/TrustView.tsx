import type { CredentialRef } from "@loft/domain/Credential";
import { Button } from "@loft/ui/button";
import { ModalView } from "@loft/ui/dialogs";
import { FieldGroup } from "@loft/ui/fields";
import { Waiting } from "@loft/ui/Waiting";
import type { ReactNode } from "react";

import { useCredentialsKit } from "../host/credentialsKit.ts";

interface TrustViewProps {
  /** What a person calls the host. */
  readonly name: string;
  /** Whether it was added just now, which a person may not know where it does not answer. */
  readonly isNew?: boolean;
  /** Nothing until it has shown them, or if it does not. */
  readonly fingerprints: ReadonlyArray<string> | undefined;
  /** Whether it showed another key before. */
  readonly isChanged?: boolean;
  /** Why it does not show any, and how it is asked again. */
  readonly unseen: { readonly error: Error | null; readonly isAsking: boolean; readonly askAgain: () => void };
  readonly trusting: { readonly error: Error | null; readonly isPending: boolean; readonly trust: () => void };
  /** Nothing more is to be said, but for `children`. */
  readonly isDone?: boolean;
  /** The pair of keys that was made for it, whose public one it does not have yet. */
  readonly pair?: CredentialRef | undefined;
  readonly children?: ReactNode;
  readonly onClose: () => void;
}

/** Asks a person whether a host is the one that they mean, by the fingerprints of its keys. In a `Modal`. */
export function TrustView({
  name,
  isNew = false,
  fingerprints,
  isChanged = false,
  unseen,
  trusting,
  isDone = false,
  pair,
  children,
  onClose,
}: TrustViewProps) {
  const { PublicKey } = useCredentialsKit();
  const isUnseen = unseen.error !== null;
  return (
    <ModalView
      title={
        isUnseen
          ? isNew
            ? `${name} is added, but isn't responding`
            : `${name} isn't responding`
          : isChanged
            ? `The host key of ${name} has changed`
            : `Trust ${name}?`
      }
      description={
        isUnseen
          ? undefined
          : isChanged
            ? "The server was set up again, or another one is answering in its place. Compare this fingerprint with one you got from the server itself."
            : "Compare this fingerprint with one you got from the server itself."
      }
      error={unseen.error ?? trusting.error}
      closing={isDone ? "Done" : "Trust later"}
      actions={
        isUnseen ? (
          <Button disabled={unseen.isAsking} onClick={unseen.askAgain}>
            Try again
          </Button>
        ) : (
          fingerprints !== undefined &&
          !isDone && (
            <Button disabled={trusting.isPending} onClick={trusting.trust}>
              Trust and connect
            </Button>
          )
        )
      }
      onClose={onClose}
    >
      {fingerprints === undefined && !isUnseen && <Waiting className="h-16">Connecting to the server…</Waiting>}
      {fingerprints?.map((fingerprint) => (
        <code key={fingerprint} className="font-mono text-xs break-all">
          {fingerprint}
        </code>
      ))}
      {pair !== undefined && (
        <FieldGroup label="Public key" hint={`Add it to ~/.ssh/authorized_keys on ${name} first.`}>
          <PublicKey credential={pair} />
        </FieldGroup>
      )}
      {children}
    </ModalView>
  );
}
