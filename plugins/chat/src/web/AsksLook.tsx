import type { PluginId } from "@loft/domain/Plugin";
import type { Request } from "@loft/domain/Request";
import type { ThreadId } from "@loft/domain/Thread";
import { useThread } from "@loft/plugin/client/known";
import { useGoTo } from "@loft/plugin/client/GoTo";
import { useStart } from "@loft/plugin/client/start";
import { ComposerControl } from "@loft/ui/ComposerControl";
import { Button } from "@loft/ui/button";
import { Popover, PopoverPopup, PopoverTrigger } from "@loft/ui/popover";
import { useState } from "react";

import { useAsks } from "../client/chat.ts";
import { serviceOf } from "../contract/Chat.ts";
import type { ChatServiceLook } from "../contract/ChatServices.ts";

export interface AsksProps {
  readonly threadId: ThreadId;
  /** By the IDs of their plugins. */
  readonly services: ReadonlyMap<PluginId, ChatServiceLook>;
}

/** Where else what a thread asks goes, and how that service looks. */
function useElsewhere({ threadId, services }: AsksProps) {
  const { data } = useAsks(threadId);
  const look = data === undefined || data === null ? undefined : services.get(serviceOf(data.connectionId));
  return data === undefined || data === null || look === undefined ? undefined : { ...data, look };
}

/** That what the thread asks goes to a chat too, and to which. */
export function AsksSign(props: AsksProps) {
  const asks = useElsewhere(props);
  const goTo = useGoTo();
  const start = useStart();
  const from = useThread(asks?.from).thread;
  const [isOpen, setIsOpen] = useState(false);
  if (asks === undefined) {
    return null;
  }
  const { name, icon: Icon } = asks.look;
  const says = `Questions and approvals go to ${asks.place ?? "your chat with Loft"} in ${name} too`;
  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <PopoverTrigger render={<ComposerControl size="xs" title={says} aria-label={says} />}>
        <Icon aria-hidden className="size-3" />
        {/* The icon says enough where there is no room, and the names beside it stay. */}
        <span data-yields="" className="truncate">
          Asks in {name}
        </span>
      </PopoverTrigger>
      <PopoverPopup side="top" align="start" width="sm">
        <div className="grid justify-items-start gap-2 text-sm">
          <p>{says}.</p>
          {from !== undefined && (
            <Button
              size="xs"
              variant="outline"
              className="max-w-full"
              onClick={() => {
                setIsOpen(false);
                start(goTo.thread(from.id));
              }}
            >
              <span className="truncate">Open “{from.title}”</span>
            </Button>
          )}
        </div>
      </PopoverPopup>
    </Popover>
  );
}

export interface AlsoProps extends AsksProps {
  readonly request: Request;
}

/** At what waits for the person, that they can answer it there. What is given only in Loft is no such thing. */
export function AlsoAsked({ request: { ask }, ...props }: AlsoProps) {
  const asks = useElsewhere(props);
  return asks !== undefined && (ask._tag === "Approval" || ask._tag === "Questions") && `Also in ${asks.look.name}`;
}
