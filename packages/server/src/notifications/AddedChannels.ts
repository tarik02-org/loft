import { ask } from "@loft/database/Store";
import { ChannelId } from "@loft/domain/Notification";
import type { PluginId } from "@loft/domain/Plugin";
import { makeAdded } from "@loft/plugin/Opening";
import type { NotificationChannel, NotificationChannels } from "@loft/plugin/server/NotificationChannels";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { NotificationStore } from "./NotificationStore.ts";
import { NotificationStoreLive } from "./NotificationStoreLive.ts";

export const channelIdOf = (by: PluginId, name: string | undefined): ChannelId =>
  ChannelId.make(name === undefined ? by : `${by}/${name}`);

/** The channels of the plugins that run now. Plugins are there before the notifications, which need all that threads do. */
export class AddedChannels extends Context.Service<
  AddedChannels,
  Effect.Success<ReturnType<typeof makeAdded<NotificationChannel>>> & Pick<NotificationChannels["Service"], "turnOn">
>()("@loft/server/notifications/AddedChannels") {}

export const makeAddedChannels = Effect.gen(function* () {
  const store = yield* NotificationStore;
  const added = yield* makeAdded<NotificationChannel>();
  return AddedChannels.of({
    ...added,
    turnOn: Effect.fn("AddedChannels.turnOn")(function* ({ id: by }, name) {
      const id = channelIdOf(by, name);
      const isChosen = (yield* ask(store.channels)).some((one) => one.id === id);
      yield* isChosen ? Effect.void : ask(store.setChannel(id, "all"));
    }),
  });
});

export const AddedChannelsLive = Layer.effect(AddedChannels, makeAddedChannels).pipe(
  Layer.provide(NotificationStoreLive),
);
