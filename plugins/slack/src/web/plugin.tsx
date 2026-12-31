import { ChatServices } from "@loft/plugin-chat/contract/ChatServices";
import { whileMissing } from "@loft/plugin/Others";
import { Connections } from "@loft/plugin/web/Connections";
import { Mentions } from "@loft/plugin/web/Mentions";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { PencilIcon, Trash2Icon } from "lucide-react";

import { Client } from "../client/client.ts";
import { slackClient } from "../client/plugin.ts";
import { ACCOUNTS } from "../Account.ts";
import { addressOfMessage, MESSAGE, messageAt, messageOfId } from "../messageAddress.ts";
import { AccountsKnown, AS_YOU } from "./AccountsKnown.tsx";
import { MARK } from "./mark.ts";
import { MessageLink, MessagePage } from "./MessageLink.tsx";
import { within } from "./slack.ts";
import { WorkspacesKnown } from "./WorkspacesKnown.tsx";

const Accounts = later(() => import("./Accounts.tsx").then((file) => file.Accounts));
const AddAccount = dialogLater(() => import("./Accounts.tsx").then((file) => file.AddAccount));
const Workspaces = later(() => import("./Workspaces.tsx").then((file) => file.Workspaces));
const ChatTrouble = later(() => import("./Workspaces.tsx").then((file) => file.ChatTrouble));
const ZoneOfWorkspace = later(() => import("./Workspaces.tsx").then((file) => file.ZoneOfWorkspace));
const ChangeDialog = dialogLater(() => import("./Workspaces.tsx").then((file) => file.ChangeDialog));
const RemoveDialog = dialogLater(() => import("./Workspaces.tsx").then((file) => file.RemoveDialog));
const WorkspaceDialog = dialogLater(() => import("./WorkspaceDialog.tsx").then((file) => file.WorkspaceDialog));

/** The workspaces of Slack in the settings, and among the chats where there are such. */
export const slackWebPlugin = WebPlugin.drawn(slackClient, {
  layer: Layer.unwrap(
    Effect.map(Client, (client) => {
      const inSlack = within(client);
      const Add = ({ onClose }: { readonly onClose: () => void }) => inSlack(<WorkspaceDialog onClose={onClose} />);
      return Layer.mergeAll(
        Connections.add({
          id: ACCOUNTS,
          title: AS_YOU,
          icon: MARK,
          words: "slack account search messages threads channels personal",
          for: "chats",
          Known: (props) => inSlack(<AccountsKnown {...props} />),
          Add: ({ onClose }) => inSlack(<AddAccount onClose={onClose} />),
          body: () => inSlack(<Accounts />),
        }),
        Mentions.add({
          kind: MESSAGE,
          Label: MessageLink,
          tab: () => undefined,
          addressOf: (id) => {
            const message = messageOfId(id);
            return message === undefined ? undefined : addressOfMessage(message);
          },
          Page: ({ address, children }) => {
            const message = messageAt(address);
            return message === undefined
              ? children(undefined)
              : inSlack(<MessagePage message={message}>{children}</MessagePage>);
          },
        }),
        // Chats have a page for them too, with all else that there is to say of a chat.
        whileMissing(
          ChatServices,
          Connections.add({
            title: "Slack",
            icon: MARK,
            words: "chat workspace bot messages channel",
            for: "chats",
            Known: (props) => inSlack(<WorkspacesKnown {...props} />),
            Add,
            body: () => inSlack(<Workspaces />),
          }),
        ),
        ChatServices.addWhileThere({
          name: "Slack",
          icon: MARK,
          Add,
          actions: [
            {
              label: "Change…",
              icon: PencilIcon,
              Dialog: (props) => inSlack(<ChangeDialog {...props} />),
            },
            {
              label: "Remove…",
              icon: Trash2Icon,
              destructive: true,
              Dialog: (props) => inSlack(<RemoveDialog {...props} />),
            },
          ],
          Zone: (props) => inSlack(<ZoneOfWorkspace {...props} />),
          Trouble: (props) => inSlack(<ChatTrouble {...props} />),
        }),
      );
    }),
  ),
});

export default slackWebPlugin;
