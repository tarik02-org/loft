import type { ShownProvider } from "@loft/domain/Machine";
import { useStatuses } from "@loft/plugin/client/connectionStatus";
import { providerStatus, ProviderRow } from "@loft/plugin/kit/EnvironmentProviders";
import { useTurnedOff } from "@loft/plugin/kit/TurnedOff";
import { MenuButton } from "@loft/ui/ContextMenu";
import { Button } from "@loft/ui/button";
import { ConfirmDialog, DialogPresence } from "@loft/ui/dialogs";
import { EllipsisIcon, KeyRoundIcon, SlidersHorizontalIcon, Trash2Icon } from "lucide-react";
import { useState } from "react";

import { PLUGIN } from "../Server.ts";
import type { ServerState } from "../Server.ts";
import { AddServerDialog, LimitsDialog } from "./dialog.ts";
import { MARK } from "./mark.ts";
import { useServers } from "./useServers.ts";
import type { ServersProps } from "./useServers.ts";

const REMOVING: Readonly<Record<ServerState, string>> = {
  Here: "Its program stops, and all its data on that server is deleted.",
  Away: "The server isn't responding, so its program stays there. To delete it and its data, run its command remove on that server.",
  Unfit:
    "Its program doesn't match this version of Loft, so it stays there. To delete it and its data, run its command remove on that server.",
};

interface ServerRowProps extends ServersProps {
  readonly provider: ShownProvider;
}

/** A server that makes environments with microsandbox. */
export function ServerRow({ client, provider }: ServerRowProps) {
  const server = useServers(client).find(({ providerId }) => providerId === provider.id);
  const statusOf = useStatuses(PLUGIN, () => client.statuses());
  const { statusOf: orOff, entry } = useTurnedOff(PLUGIN);
  const [isRemoving, setIsRemoving] = useState(false);
  const [isRenewing, setIsRenewing] = useState(false);
  const [isChangingKey, setIsChangingKey] = useState(false);
  const [isLimiting, setIsLimiting] = useState(false);
  if (server === undefined) {
    return <ProviderRow provider={provider} icon={MARK} />;
  }
  return (
    <>
      <ProviderRow
        provider={provider}
        icon={MARK}
        status={orOff(provider.id, statusOf(provider.id) ?? providerStatus(provider))}
        control={
          <>
            {server.state === "Unfit" && (
              <Button
                size="xs"
                variant="outline"
                onClick={() => {
                  setIsRenewing(true);
                }}
              >
                Show the command
              </Button>
            )}
            <MenuButton
              entries={[
                {
                  label: "Limits…",
                  icon: SlidersHorizontalIcon,
                  onSelect: () => {
                    setIsLimiting(true);
                  },
                },
                server.state === "Here" && {
                  label: "New key…",
                  icon: KeyRoundIcon,
                  onSelect: () => {
                    setIsChangingKey(true);
                  },
                },
                entry(provider.id),
                {
                  label: "Remove…",
                  icon: Trash2Icon,
                  destructive: true,
                  onSelect: () => {
                    setIsRemoving(true);
                  },
                },
              ]}
              render={<Button size="icon-xs" variant="ghost-muted" aria-label={`More for ${provider.name}`} />}
            >
              <EllipsisIcon />
            </MenuButton>
          </>
        }
      />
      <DialogPresence>
        {isRemoving ? (
          <ConfirmDialog
            title={`Remove ${provider.name}?`}
            description={`${REMOVING[server.state]} Delete the sandboxes on it first.`}
            action="Remove"
            onConfirm={() => client.remove({ providerId: server.providerId })}
            onClose={() => {
              setIsRemoving(false);
            }}
          />
        ) : isChangingKey ? (
          <ConfirmDialog
            title={`Give ${provider.name} a new key?`}
            description="The server uses it to connect to Loft, and the old key stops working. If someone else may have a copy of the old key, remove the server and add it again instead."
            action="New key"
            onConfirm={() => client.newKey({ providerId: server.providerId })}
            onClose={() => {
              setIsChangingKey(false);
            }}
          />
        ) : isLimiting ? (
          <LimitsDialog
            client={client}
            server={server}
            onClose={() => {
              setIsLimiting(false);
            }}
          />
        ) : isRenewing ? (
          <AddServerDialog
            client={client}
            renews={server}
            onClose={() => {
              setIsRenewing(false);
            }}
          />
        ) : undefined}
      </DialogPresence>
    </>
  );
}
