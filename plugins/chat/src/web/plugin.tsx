import { makeAdded } from "@loft/plugin/Opening";
import type { Added } from "@loft/plugin/Opening";
import { Connections } from "@loft/plugin/web/Connections";
import type { ConnectionsKnownProps } from "@loft/plugin/web/Connections";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { Looks } from "@loft/plugin/web/Looks";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { later } from "@loft/ui/later";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";

import { Client, within } from "../client/chat.ts";
import { chatClient } from "../client/plugin.ts";
import { ChatServices } from "../contract/ChatServices.ts";
import type { ChatServiceLook } from "../contract/ChatServices.ts";
import { AWAY } from "../Away.ts";
import { MOVED } from "../Moved.ts";
import { OTHERS } from "../Others.ts";
import { SENT } from "../Sent.ts";
import { AlsoAsked, AsksSign } from "./AsksLook.tsx";
import type { AlsoProps, AsksProps } from "./AsksLook.tsx";
import { AwayLook } from "./AwayLook.tsx";
import { ChatsKnown } from "./ChatsKnown.tsx";
import { MovedLook } from "./MovedLook.tsx";
import { OthersLook } from "./OthersLook.tsx";
import { Mentioned, Unanswered, Where } from "./ReplyLook.tsx";
import type { MentionedProps, UnansweredProps, WhereProps } from "./ReplyLook.tsx";
import { SentLook } from "./SentLook.tsx";

const ChatsPage = later(() => import("./ChatsPage.tsx").then((file) => file.ChatsPage));
const BotStudio = later(() => import("./BotStudio.tsx").then((file) => file.BotStudio));

const replies = Looks.addMade(
  Effect.map(Client, (shared) => {
    const inChat = within(shared);
    return {
      of: "reply" as const,
      Where: (props: WhereProps) => inChat(<Where {...props} />),
      Mentioned: (props: MentionedProps) => inChat(<Mentioned {...props} />),
      Unanswered: (props: UnansweredProps) => inChat(<Unanswered {...props} />),
    };
  }),
);

const items = Items.addMade(
  Effect.map(Client, (shared) =>
    makeItemRow(MOVED, ({ data, children }) => (
      <MovedLook data={data} inChat={within(shared)}>
        {children}
      </MovedLook>
    )),
  ),
);

const others = Items.addMade(Effect.succeed(makeItemRow(OTHERS, OthersLook)));
const sent = Items.addMade(Effect.succeed(makeItemRow(SENT, SentLook)));
const away = Items.addMade(Effect.succeed(makeItemRow(AWAY, AwayLook)));

/** Conversations with agents in the chats of other services, in the app. */
export const chatWebPlugin = WebPlugin.drawn(chatClient, {
  gives: [ChatServices],
  layer: Layer.mergeAll(
    replies,
    items,
    others,
    away,
    sent,
    Layer.effect(
      ChatServices,
      Effect.gen(function* () {
        const inChat = within(yield* Client);
        const { add, changes } = yield* makeAdded<ChatServiceLook>();
        /** Each service has a page of its own, by the ID of its plugin. */
        const pageOf = ({ by, thing: look }: Added<ChatServiceLook>) =>
          Connections.put({
            id: by,
            title: look.name,
            icon: look.icon,
            words: "bot chats messenger direct mention",
            for: "chats",
            Known: (props: ConnectionsKnownProps) => inChat(<ChatsKnown {...props} service={by} look={look} />),
            Add: ({ onClose }: { readonly onClose: () => void }) => <look.Add onClose={onClose} />,
            body: () => inChat(<ChatsPage service={by} look={look} />),
            Item: ({ itemKey }: { readonly itemKey: string }) =>
              inChat(<BotStudio service={by} look={look} itemKey={itemKey} />),
          });
        const asksOf = (all: ReadonlyArray<Added<ChatServiceLook>>) => {
          const services = new Map(all.map(({ by, thing }) => [by, thing]));
          return Looks.put({
            of: "asks" as const,
            Sign: (props: Omit<AsksProps, "services">) => inChat(<AsksSign {...props} services={services} />),
            Also: (props: Omit<AlsoProps, "services">) => inChat(<AlsoAsked {...props} services={services} />),
          });
        };
        yield* changes.pipe(
          Stream.switchMap((all) =>
            Stream.scoped(
              Stream.concat(
                Stream.fromEffect(Effect.andThen(Effect.forEach(all, pageOf, { discard: true }), asksOf(all))),
                Stream.never,
              ),
            ),
          ),
          Stream.runDrain,
          Effect.forkScoped,
        );
        return { add };
      }),
    ),
  ),
});

export default chatWebPlugin;
