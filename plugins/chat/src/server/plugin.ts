import { ask } from "@loft/database/Store";
import type { ThreadId } from "@loft/domain/Thread";
import { Caller } from "@loft/plugin/server/Caller";
import { Items, readAs } from "@loft/plugin/server/Items";
import { Hosts } from "@loft/plugin/server/Hosts";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import { Told } from "@loft/plugin/server/Told";
import * as UrlPath from "@loft/utils/UrlPath";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { CHAT } from "../contract/Chat.ts";
import { SENT } from "../Sent.ts";
import { Chats, ChatsLive } from "./Chats.ts";
import { ChatStore, ChatStoreLive } from "./ChatStore.ts";
import { Connections } from "../contract/Connections.ts";
import { Answered, handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { changedTold, placesTold, reactionsTold, rulesTold } from "./notes.ts";
import { outcomes } from "./outcomes.ts";
import { reportTools } from "./reportTools.ts";
import { ruleTools } from "./ruleTools.ts";
import { tools } from "./tools.ts";

/** Of a long conversation, those where somebody wrote last. */
const MOST_PLACES = 20;

/** Agents know where their words go. */
const told = Told.addMade(
  Effect.map(Chats, ({ connections, placesFor }) => ({
    id: "place",
    title: "Where your answers go",
    when: "message" as const,
    text: Effect.gen(function* () {
      const { threadId } = yield* Caller;
      const all = yield* connections;
      const services = new Map(all.map(({ id, serviceName }) => [id, serviceName]));
      const ties = yield* placesFor(threadId);
      const places = ties.flatMap(({ name, called, connectionId, isFirst, isOwners, isOnAsk }) => {
        const serviceName = services.get(connectionId);
        return serviceName === undefined ? [] : [{ name, called, serviceName, isFirst, isOwners, isOnAsk }];
      });
      // There are few of these, as a person has said each.
      const shown = [
        ...places.filter(({ isFirst }) => isFirst),
        ...places.filter(({ isFirst }) => !isFirst).slice(0, MOST_PLACES),
      ];
      const reacting = new Map<string, string>();
      for (const { id, serviceName, reacting: found = Effect.undefined } of all) {
        const { kinds } = (ties.some(({ connectionId }) => connectionId === id) ? yield* found : undefined) ?? {};
        if (kinds !== undefined) {
          reacting.set(serviceName, kinds);
        }
      }
      const kindsOf = [...reacting].map(([serviceName, kinds]) => ({ serviceName, kinds }));
      // In an order that stays, or it would be told again with each message.
      return places.length === 0
        ? null
        : placesTold(
            shown.toSorted((one, other) => (one.name < other.name ? -1 : 1)),
            {
              reacting: kindsOf.toSorted((one, other) => (one.serviceName < other.serviceName ? -1 : 1)),
              knowsLinks: all.some(
                (one) => one.people !== undefined && ties.some(({ connectionId }) => connectionId === one.id),
              ),
            },
          );
    }),
  })),
);

/** Something of a thread with places, for its agent. Of all others nothing is looked for. */
const toldIfTied = <E>(tell: (id: ThreadId) => Effect.Effect<string | null, E>) =>
  Effect.gen(function* () {
    const { threadId } = yield* Caller;
    const { ties } = yield* ChatStore;
    return (yield* ask(ties.ofThread(threadId))).length === 0 ? null : yield* tell(threadId);
  });
/** What became of messages since, with whatever comes next, wherever that is from. */
const changed = Told.addMade(
  Effect.map(ChatStore, (store) => ({
    id: "changed",
    title: "Messages that were changed after you had them",
    when: "message" as const,
    text: Effect.provideService(
      toldIfTied((id) => Effect.map(ask(store.marks.changedIn(id)), changedTold)),
      ChatStore,
      store,
    ),
  })),
);
const reacted = Told.addMade(
  Effect.map(ChatStore, (store) => ({
    id: "reactions",
    title: "Reactions to what you wrote in chats",
    when: "message" as const,
    text: Effect.provideService(
      toldIfTied((id) => Effect.map(ask(store.reactions.ofThread(id)), reactionsTold)),
      ChatStore,
      store,
    ),
  })),
);

/** And how the person gives them a place, as none of them would know that it can be done. */
const toldOfRules = Told.addMade(
  Effect.map(Effect.all([Chats, Hosts]), ([{ within }, { home }]) => ({
    id: "first",
    title: "Where you may write first",
    when: "session" as const,
    text: Effect.gen(function* () {
      const { projectId, isSubagent } = yield* Caller;
      const all = isSubagent ? [] : yield* within(projectId);
      return all.length === 0
        ? null
        : rulesTold(
            all.map(({ id, name, serviceName }) => ({
              name: `${name} (${serviceName})`,
              url: UrlPath.make`${UrlPath.raw(home)}/?settings=${id.slice(0, id.indexOf(":"))}&row=${id}`,
            })),
          );
    }),
  })),
);

/** Conversations with agents in the chats of other services. It knows none of these itself. */
export const chatPlugin = ServerPlugin.make({
  id: CHAT,
  name: "Chat",
  description: "Talk to agents from chats such as Slack.",
  gives: [Connections],
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    Layer.effect(
      Connections,
      Effect.map(Chats, ({ add }) => ({ add })),
    ),
    told,
    toldOfRules,
    changed,
    reacted,
    outcomes,
    // The agent knows it from its own call.
    Items.add(readAs(SENT, () => null)),
    tools,
    ruleTools,
    reportTools,
    Layer.provide(answers(Answered), handlers),
  ).pipe(Layer.provideMerge(ChatsLive), Layer.provideMerge(ChatStoreLive)),
});

export default chatPlugin;
