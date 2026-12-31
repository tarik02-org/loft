import { Button } from "@loft/ui/button";
import { DialogDescription, DialogFooter, DialogHeader, DialogPanel, DialogTitle } from "@loft/ui/dialog";
import { Modal } from "@loft/ui/dialogs";
import { Failed } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";
import { ExternalLinkIcon } from "lucide-react";
import { useEffect, useEffectEvent, useState } from "react";

import type { ShownConnection } from "../contract/Chat.ts";
import { useLinkAccount } from "../client/chat.ts";
import { SHOWN_HERE } from "@loft/plugin/client/change";

interface LinkAccountProps {
  readonly connection: ShownConnection;
  readonly onClose: () => void;
}

/** Shows the code that proves whose account it is. It closes by itself once the bot got it. */
export function LinkAccount({ connection, onClose }: LinkAccountProps) {
  const { id, name, serviceName, owner } = connection;
  const link = useLinkAccount();
  const [before] = useState(owner);
  const isLinked = owner !== null && owner.userId !== before?.userId;
  const begin = useEffectEvent(() => {
    link.mutate(id, { failed: SHOWN_HERE });
  });
  useEffect(() => {
    begin();
  }, []);
  const close = useEffectEvent(onClose);
  useEffect(() => {
    if (isLinked) {
      close();
    }
  }, [isLinked]);
  const { data } = link;
  return (
    <Modal onClose={onClose}>
      <DialogHeader>
        <DialogTitle>Link your account in {name}</DialogTitle>
        <DialogDescription>
          {data === undefined || data.url === null
            ? `Send this code to the bot in ${serviceName}, in a direct chat.`
            : `Open the bot in ${serviceName} and send it the code, or write it there yourself.`}{" "}
          Agents will treat what you write there as if you wrote it here.
        </DialogDescription>
      </DialogHeader>
      <DialogPanel className="grid gap-3">
        {data !== undefined && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-muted/60 px-4 py-3">
            <code className="text-2xl font-medium tracking-widest">{data.code}</code>
            <CopyButton text={data.code} label="Copy code" />
          </div>
        )}
        {data !== undefined && <p className="text-xs text-muted-foreground">The code works once, for ten minutes.</p>}
        <Failed error={link.error} />
      </DialogPanel>
      <DialogFooter>
        <Button
          variant="outline"
          isBusy={link.isPending}
          onClick={() => {
            begin();
          }}
        >
          New code
        </Button>
        {data !== undefined && data.url !== null && (
          <Button
            render={
              <a
                href={data.url}
                target="_blank"
                rel="noopener noreferrer"
                aria-label={`Open the bot in ${serviceName}`}
              />
            }
          >
            <ExternalLinkIcon />
            Open {serviceName}
          </Button>
        )}
      </DialogFooter>
    </Modal>
  );
}
