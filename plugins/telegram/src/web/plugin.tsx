import { ChatServices } from "@loft/plugin-chat/contract/ChatServices";
import { whileMissing } from "@loft/plugin/Others";
import { Connections } from "@loft/plugin/web/Connections";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { ArchiveIcon, PencilIcon, Trash2Icon } from "lucide-react";

import { Client } from "../client/client.ts";
import { telegramClient } from "../client/plugin.ts";
import { BotsKnown } from "./BotsKnown.tsx";
import { MARK } from "./mark.ts";
import { within } from "./telegram.ts";

const Bots = later(() => import("./Bots.tsx").then((file) => file.Bots));
const ZoneOfBot = later(() => import("./Bots.tsx").then((file) => file.ZoneOfBot));
const ChangeDialog = dialogLater(() => import("./Bots.tsx").then((file) => file.ChangeDialog));
const KeptOfChat = dialogLater(() => import("./Bots.tsx").then((file) => file.KeptOfChat));
const RemoveDialog = dialogLater(() => import("./Bots.tsx").then((file) => file.RemoveDialog));
const BotDialog = dialogLater(() => import("./BotDialog.tsx").then((file) => file.BotDialog));

/** The bots of Telegram in the settings, and among the chats where there are such. */
export const telegramWebPlugin = WebPlugin.drawn(telegramClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inTelegram = within(client);
      const Add = ({ onClose }: { readonly onClose: () => void }) => inTelegram(<BotDialog onClose={onClose} />);
      return Layer.mergeAll(
        // Chats have a page for them too, with all else that there is to say of a chat.
        whileMissing(
          ChatServices,
          Connections.add({
            title: "Telegram",
            icon: MARK,
            words: "chat bot messages group BotFather",
            for: "chats",
            Known: (props) => inTelegram(<BotsKnown {...props} />),
            Add,
            body: () => inTelegram(<Bots />),
          }),
        ),
        ChatServices.addWhileThere({
          name: "Telegram",
          icon: MARK,
          Add,
          Zone: (props) => inTelegram(<ZoneOfBot {...props} />),
          actions: [
            { label: "Change…", icon: PencilIcon, Dialog: (props) => inTelegram(<ChangeDialog {...props} />) },
            { label: "Stored messages…", icon: ArchiveIcon, Dialog: (props) => inTelegram(<KeptOfChat {...props} />) },
            {
              label: "Remove…",
              icon: Trash2Icon,
              destructive: true,
              Dialog: (props) => inTelegram(<RemoveDialog {...props} />),
            },
          ],
        }),
      );
    }),
  ),
});

export default telegramWebPlugin;
