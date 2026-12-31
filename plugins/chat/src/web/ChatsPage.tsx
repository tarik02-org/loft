import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { ConnectionDialog, ConnectionMark } from "@loft/ui/ConnectionStatus";
import { Button } from "@loft/ui/button";
import { DialogPresence } from "@loft/ui/dialogs";
import { ListChecksIcon, UserRoundXIcon } from "lucide-react";
import { useState } from "react";

import type { ConnectionId, ShownConnection } from "../contract/Chat.ts";
import { useUnlinkAccount } from "../client/chat.ts";
import type { ChatAction } from "../contract/ChatServices.ts";
import { ChatRules } from "./ChatRules.tsx";
import { LinkAccount } from "./LinkAccount.tsx";
import { NewGroups } from "./NewGroups.tsx";
import { LINK, useConnectionsOf, useDetailOf } from "./ChatsKnown.tsx";
import type { OfServiceProps } from "./ChatsKnown.tsx";

const NONE: ReadonlyArray<ShownConnection> = [];
/** The bots of a service, and whose account the person has there. */
export function ChatsPage({ service, look }: OfServiceProps) {
  const { connections: known, error } = useConnectionsOf(service);
  const detailOf = useDetailOf();
  const unlink = useUnlinkAccount();
  const [linking, setLinking] = useState<ConnectionId>();
  const [ruling, setRuling] = useState<ConnectionId>();
  const [doing, setDoing] = useState<{ readonly id: ConnectionId; readonly Dialog: ChatAction["Dialog"] }>();
  const connections = known ?? NONE;
  const linked = connections.find(({ id }) => id === linking);
  const ruled = connections.find(({ id }) => id === ruling);
  const { Trouble, Zone } = look;
  const { isOff, statusOf: orOff, entry } = useTurnedOff(service);
  return (
    <>
      <ConnectedThings
        title={look.name}
        one="bot"
        things={known}
        error={unlink.error ?? error}
        keyOf={({ id }) => id}
        iconOf={() => look.icon}
        nameOf={({ name }) => name}
        detail={(one) => detailOf(one).join(" · ")}
        state={({ id, status }) => <ConnectionMark state={orOff(id, status).state} />}
        control={({ id, owner }) =>
          owner === null &&
          !isOff(id) && (
            <Button
              size="xs"
              onClick={() => {
                setLinking(id);
              }}
            >
              {LINK}
            </Button>
          )
        }
        more={(one) => one.owner !== null && one.newGroups.length > 0 && <NewGroups connection={one} />}
        entries={({ id, owner }) => {
          const own = look.actions.map(({ label, icon, destructive = false, Dialog }) => ({
            label,
            icon,
            destructive,
            onSelect: () => {
              setDoing({ id, Dialog });
            },
          }));
          return [
            ...own.filter(({ destructive }) => !destructive),
            // Nobody is answered before that, whatever a rule says.
            owner !== null && {
              label: "Rules…",
              icon: ListChecksIcon,
              onSelect: () => {
                setRuling(id);
              },
            },
            owner !== null &&
              !isOff(id) && {
                label: "Link another account…",
                onSelect: () => {
                  setLinking(id);
                },
              },
            owner !== null && {
              label: "Unlink your account",
              icon: UserRoundXIcon,
              destructive: true,
              onSelect: () => {
                unlink.mutate(id, { failed: "Couldn't unlink your account" });
              },
            },
            entry(id),
            ...own.filter(({ destructive }) => destructive),
          ];
        }}
        opens={() => "look"}
        dialog={(opened, onClose) => {
          // It may do otherwise by now than when it was opened.
          const one = connections.find(({ id }) => id === opened?.id) ?? opened;
          return one === undefined ? (
            <></>
          ) : (
            <ConnectionDialog
              title={look.name}
              detail={[one.name, ...detailOf(one)].join(" · ")}
              status={orOff(one.id, one.status)}
              onClose={onClose}
            >
              {Trouble !== undefined && !isOff(one.id) && <Trouble connectionId={one.id} />}
              {Zone !== undefined && <Zone connectionId={one.id} />}
            </ConnectionDialog>
          );
        }}
      />
      <DialogPresence>
        {linked === undefined ? undefined : (
          <LinkAccount
            connection={linked}
            onClose={() => {
              setLinking(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {ruled === undefined ? undefined : (
          <ChatRules
            connection={ruled}
            onClose={() => {
              setRuling(undefined);
            }}
          />
        )}
      </DialogPresence>
      <DialogPresence>
        {doing === undefined ? undefined : (
          <doing.Dialog
            connectionId={doing.id}
            onClose={() => {
              setDoing(undefined);
            }}
          />
        )}
      </DialogPresence>
    </>
  );
}
