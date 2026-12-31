import type { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { useZones } from "@loft/plugin/client/known";
import { ZoneInPlace } from "@loft/plugin/kit/AccountZones";
import { ConfirmDialog } from "@loft/ui/dialogs";
import { Note, State } from "@loft/ui/notes";
import { CopyButton } from "@loft/ui/parts";

import { connectionOf } from "../Workspace.ts";
import type { SaveWorkspace, Workspace } from "../Workspace.ts";
import { MARK } from "./mark.ts";
import { useRemoveWorkspace, useSaveWorkspace, useWorkspaces } from "./slack.ts";
import { WorkspaceDialog, ZONE_HINT } from "./WorkspaceDialog.tsx";
import { HEARD, NEEDS_YOU } from "./WorkspacesKnown.tsx";

const WARNING =
  "Your agents can no longer be reached from this workspace. The app stays in Slack until you delete it there.";
/** Where Slack is to send to, while it does not yet. */
const Address = ({ address }: { readonly address: string }) => (
  <span className="flex min-w-0 items-center gap-2">
    <code className="min-w-0 truncate text-xs">{address}</code>
    <CopyButton text={address} label="Copy address" size="icon-xs" />
  </span>
);

/** What a person has to do something about, and nothing while all is well. */
const Trouble = ({ workspace: { problem, address } }: { readonly workspace: Workspace }) =>
  problem === null ? null : (
    <Note tone="warning">
      <span className="grid gap-1.5">
        {problem}
        {address !== null && <Address address={address} />}
      </span>
    </Note>
  );

/** The workspaces that Loft is in. */
export function Workspaces() {
  const { data: workspaces, error } = useWorkspaces();
  const zones = useZones();
  const remove = useRemoveWorkspace();
  return (
    <ConnectedThings
      title="Slack"
      one="workspace"
      iconOf={() => MARK}
      things={workspaces}
      error={error ?? remove.error}
      keyOf={({ id }) => id}
      nameOf={({ name }) => name}
      detail={({ way, zoneId }) =>
        [HEARD[way], zones.length > 1 ? zones.find(({ id }) => id === zoneId)?.name : undefined]
          .filter((part) => part !== undefined)
          .join(" · ")
      }
      state={({ problem }) => problem !== null && <State tone="warning">{NEEDS_YOU}</State>}
      more={(workspace) => <Trouble workspace={workspace} />}
      dialog={(workspace, onClose) => <WorkspaceDialog workspace={workspace} onClose={onClose} />}
      warning={() => WARNING}
      onRemove={({ id }) => remove.run(id)}
    />
  );
}

interface OnChatsProps {
  readonly connectionId: ConnectionId;
}
/** The workspace of a row on the page that chats have for Slack. */
const useOfChat = (connectionId: ConnectionId) =>
  useWorkspaces().data?.find((workspace) => connectionId === connectionOf(workspace));

/** The address that Slack has not come to yet. What is wrong, that page says itself. */
export function ChatTrouble({ connectionId }: OnChatsProps) {
  const workspace = useOfChat(connectionId);
  return workspace === undefined || workspace.problem === null || workspace.address === null ? null : (
    <Address address={workspace.address} />
  );
}

/** Its zone, in the dialog that chats have for it. */
export function ZoneOfWorkspace({ connectionId }: OnChatsProps) {
  const workspace = useOfChat(connectionId);
  const save = useSaveWorkspace();
  if (workspace === undefined) {
    return null;
  }
  const { id, botToken, way, appToken } = workspace;
  // It is heard as before: without a secret, the one that there is stays.
  const hears: SaveWorkspace["hears"] | undefined =
    way === "webhook"
      ? { _tag: "Webhook", hookKey: null, signingSecret: null }
      : appToken === null
        ? undefined
        : { _tag: "Socket", appToken };
  return (
    hears !== undefined && (
      <ZoneInPlace
        value={workspace.zoneId}
        hint={() => ZONE_HINT}
        save={(zoneId) => save.run({ id, zoneId, botToken, hears })}
      />
    )
  );
}

interface ChatDialogProps extends OnChatsProps {
  readonly onClose: () => void;
}

export function ChangeDialog({ connectionId, onClose }: ChatDialogProps) {
  const workspace = useOfChat(connectionId);
  return workspace === undefined ? null : <WorkspaceDialog workspace={workspace} onClose={onClose} />;
}

export function RemoveDialog({ connectionId, onClose }: ChatDialogProps) {
  const workspace = useOfChat(connectionId);
  const remove = useRemoveWorkspace();
  return workspace === undefined ? null : (
    <ConfirmDialog
      title={`Remove ${workspace.name}?`}
      description={WARNING}
      action="Remove"
      onConfirm={() => remove.run(workspace.id)}
      onClose={onClose}
    />
  );
}
