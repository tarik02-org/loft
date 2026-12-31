import type { McpServer } from "@loft/domain/McpServer";
import type { McpTrial } from "@loft/domain/McpTrial";
import { DialogHeader, DialogPanel, DialogTitle } from "@loft/ui/dialog";
import { FORM_WIDTH, Modal } from "@loft/ui/dialogs";
import { Spinner } from "@loft/ui/spinner";
import * as Effect from "effect/Effect";

import { McpSignInForm } from "#/components/settings/connections/McpSignInForm.tsx";
import { useMcpTrial, useSaveMcpServer } from "@loft/client/queries/mcpServers";

/** While nobody knows what it wants. It says so itself then, as one goes to its page. */
const UNKNOWN: McpTrial = { problem: null, about: null, page: null, place: null, scopes: [], redirectUrl: "" };

interface McpSignInDialogProps {
  readonly server: McpServer;
  readonly onClose: () => void;
}

/** Signing in to a server that is there, again or as somebody else. */
export function McpSignInDialog({ server, onClose }: McpSignInDialogProps) {
  const { name, title: called, at, zones } = server;
  const { data, isPending } = useMcpTrial(server);
  const save = useSaveMcpServer();
  const title = `Sign in to ${called}`;
  return (
    <Modal className={FORM_WIDTH} onClose={onClose}>
      {isPending ? (
        <>
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
          <DialogPanel>
            <Spinner tone="muted" aria-label="Checking" />
          </DialogPanel>
        </>
      ) : (
        <McpSignInForm
          server={server}
          trial={data ?? UNKNOWN}
          title={title}
          isThere
          onLeave={() => Effect.void}
          onSignIn={(ref) => save.run({ name, at, zones, signIn: { _tag: "Credential", ref } })}
          onClose={onClose}
        />
      )}
    </Modal>
  );
}
