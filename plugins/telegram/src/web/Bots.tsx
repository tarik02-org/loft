import type { ConnectionId } from "@loft/plugin-chat/contract/Chat";
import { useZones } from "@loft/plugin/client/known";
import { ZoneInPlace } from "@loft/plugin/kit/AccountZones";
import { ConnectedThings } from "@loft/plugin/kit/ConnectedThings";
import { ConfirmDialog } from "@loft/ui/dialogs";
import { Note, State } from "@loft/ui/notes";

import { connectionOf } from "../Bot.ts";
import { BotDialog, ZONE_HINT } from "./BotDialog.tsx";
import { KeptDialog } from "./KeptDialog.tsx";
import { MARK } from "./mark.ts";
import { useBots, useRemoveBot, useSaveBot } from "./telegram.ts";
import { NEEDS_YOU } from "./BotsKnown.tsx";

const WARNING =
  "Your agents can no longer be reached through this bot, and its stored messages are deleted. The bot stays in Telegram until you delete it with @BotFather.";
/** The bots that Loft speaks as, where nothing else shows them. */
export function Bots() {
  const { data: bots, error } = useBots();
  const zones = useZones();
  const remove = useRemoveBot();
  return (
    <ConnectedThings
      title="Telegram"
      one="bot"
      iconOf={() => MARK}
      things={bots}
      error={error ?? remove.error}
      keyOf={({ id }) => id}
      nameOf={({ username }) => `@${username}`}
      detail={({ zoneId }) => (zones.length > 1 ? (zones.find(({ id }) => id === zoneId)?.name ?? "") : "")}
      state={({ problem }) => problem !== null && <State tone="warning">{NEEDS_YOU}</State>}
      more={({ problem }) => problem !== null && <Note tone="warning">{problem}</Note>}
      dialog={(bot, onClose) => <BotDialog bot={bot} onClose={onClose} />}
      warning={() => WARNING}
      onRemove={({ id }) => remove.run(id)}
    />
  );
}

interface ChatDialogProps {
  readonly connectionId: ConnectionId;
  readonly onClose: () => void;
}
/** The bot of a row on the page that chats have for Telegram. */
const useOfChat = (connectionId: ConnectionId) => useBots().data?.find((bot) => connectionId === connectionOf(bot));

export function ChangeDialog({ connectionId, onClose }: ChatDialogProps) {
  const bot = useOfChat(connectionId);
  return bot === undefined ? null : <BotDialog bot={bot} onClose={onClose} />;
}

/** Its zone, in the dialog that chats have for it. */
export function ZoneOfBot({ connectionId }: Pick<ChatDialogProps, "connectionId">) {
  const bot = useOfChat(connectionId);
  const save = useSaveBot();
  return (
    bot !== undefined && (
      <ZoneInPlace
        value={bot.zoneId}
        hint={() => ZONE_HINT}
        save={(zoneId) => save.run({ id: bot.id, zoneId, token: bot.token, keptDays: bot.keptDays })}
      />
    )
  );
}

export function KeptOfChat({ connectionId, onClose }: ChatDialogProps) {
  const bot = useOfChat(connectionId);
  return bot === undefined ? null : <KeptDialog bot={bot} onClose={onClose} />;
}

export function RemoveDialog({ connectionId, onClose }: ChatDialogProps) {
  const bot = useOfChat(connectionId);
  const remove = useRemoveBot();
  return bot === undefined ? null : (
    <ConfirmDialog
      title={`Remove @${bot.username}?`}
      description={WARNING}
      action="Remove"
      onConfirm={() => remove.run(bot.id)}
      onClose={onClose}
    />
  );
}
