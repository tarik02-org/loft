import { useEndSignInTo } from "@loft/client/queries/harnesses";
import type { Harness } from "@loft/domain/Harness";
import type { TerminalId } from "@loft/domain/Terminal";
import { UNSAID } from "@loft/plugin/client/change";
import { Waiting } from "@loft/ui/Waiting";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence, Modal } from "@loft/ui/dialogs";
import { DialogDescription, DialogHeader, DialogTitle } from "@loft/ui/dialog";
import { Failed } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import * as Effect from "effect/Effect";
import { useState } from "react";

import { TerminalView } from "#/components/dock/TerminalView.tsx";
import { toSignIn } from "#/components/settings/providers/toSignIn.ts";

interface SignInTerminalProps {
  readonly name: Harness["name"];
  /** The environment that the program is on. */
  readonly host: string;
  readonly hint: Harness["signIn"];
  readonly opening: {
    readonly data: TerminalId | undefined;
    readonly error: Error | null;
    readonly isPending: boolean;
  };
  readonly onOpenAgain: () => void;
  readonly onEnded: () => void;
  readonly onClose: () => void;
}

/** The private shell on the host. What it wants opened or typed elsewhere is above it, to press. */
export function SignInTerminal({ name, host, hint, opening, onOpenAgain, onEnded, onClose }: SignInTerminalProps) {
  const { data: terminalId, error, isPending } = opening;
  const end = useEndSignInTo();
  const [hasEnded, setHasEnded] = useState(false);
  const [isAsking, setIsAsking] = useState(false);
  const [address, setAddress] = useState<string>();
  const [code, setCode] = useState<string>();
  return (
    <Modal
      // It doesn't grow as it comes: the terminal measures its letters then.
      className="data-starting-style:scale-100 sm:max-w-3xl"
      onClose={() => {
        if (terminalId !== undefined && !hasEnded) {
          setIsAsking(true);
          return;
        }
        // Whatever is left there is taken away before the next one.
        end.mutate(name, { failed: UNSAID });
        onClose();
      }}
    >
      <DialogHeader className="pb-3 max-sm:pb-3">
        <DialogTitle>Sign in to {name}</DialogTitle>
        <DialogDescription>On {host}</DialogDescription>
      </DialogHeader>
      <div className="flex h-9 shrink-0 items-center gap-1 px-6 text-sm">
        {address === undefined && code === undefined && hint !== null && (
          <>
            Run <code className="min-w-0 truncate font-mono select-all">{hint}</code>
            <CopyButton text={hint} label="Copy the command" size="icon-xs" />
          </>
        )}
        {address !== undefined && (
          <>
            <a href={address} target="_blank" rel="noreferrer" className="min-w-0 truncate text-link underline">
              {address}
            </a>
            <CopyButton text={address} label="Copy the address" size="icon-xs" />
          </>
        )}
        {code !== undefined && (
          <>
            <code className="ms-auto shrink-0 ps-2 font-mono select-all">{code}</code>
            <CopyButton text={code} label="Copy the code" size="icon-xs" />
          </>
        )}
      </div>
      <div className="flex h-96 min-h-0 shrink flex-col rounded-b-[inherit] border-t bg-(--terminal-background) px-6 pt-3 pb-4">
        {terminalId !== undefined ? (
          <TerminalView
            isPrivate
            terminalId={terminalId}
            onEnd={() => {
              setHasEnded(true);
              onEnded();
            }}
            onPrinted={(lines) => {
              const found = toSignIn(lines);
              setAddress(found.address);
              setCode(found.code);
            }}
          />
        ) : error !== null && !isPending ? (
          <div className="m-auto grid justify-items-center gap-3">
            <Failed error={error} />
            <Button variant="outline" onClick={onOpenAgain}>
              Try again
            </Button>
          </div>
        ) : (
          <Waiting className="flex-1" />
        )}
      </div>
      <DialogPresence>
        {isAsking && !hasEnded ? (
          <ConfirmDialog
            title="End the shell?"
            description={`It's still running on ${host}.`}
            action="End"
            onConfirm={() =>
              Effect.map(end.run(name), () => {
                onEnded();
                onClose();
              })
            }
            onClose={() => {
              setIsAsking(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </Modal>
  );
}
