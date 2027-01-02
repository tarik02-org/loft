import { Rejected } from "@loft/domain/error";
import { Self } from "@loft/plugin/Self";
import { NO_ZONE } from "@loft/domain/Zones";
import { Keychain } from "@loft/plugin/server/Keychain";
import { NotificationChannels } from "@loft/plugin/server/NotificationChannels";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { NtfyRpcs } from "../NtfyRpcs.ts";
import { partsOf, PLUGIN } from "../Topic.ts";
import { makeChannel } from "./channel.ts";
import { migrations, topics } from "./migrations.ts";
import { TopicStore, TopicStoreLive } from "./TopicStore.ts";

const handlers = NtfyRpcs.toLayer(
  Effect.gen(function* () {
    const store = yield* TopicStore;
    const channels = yield* NotificationChannels;
    const self = yield* Self;
    return NtfyRpcs.of({
      topic: () => Effect.map(store.get, (topic) => topic ?? null),
      save: Effect.fnUntraced(function* ({ address, credential }) {
        if (partsOf(address) === undefined) {
          return yield* new Rejected({
            reason: { _tag: "Invalid" },
            detail: "Enter the address of a topic, such as https://ntfy.sh/my-loft",
          });
        }
        const isNew = (yield* store.get) === undefined;
        yield* store.save({ address: address.trim(), credential });
        // Another address of one that was turned off leaves it off.
        yield* isNew ? channels.turnOn(self) : Effect.void;
      }),
      remove: () => store.remove,
    });
  }),
);

/** The token of the topic, for who is about to delete it. */
const uses = Keychain.addMade(
  Effect.map(TopicStore, (store) => ({
    credentials: Effect.map(store.get, (topic) =>
      topic === undefined || topic.credential === null
        ? []
        : [
            {
              credential: topic.credential,
              kindName: "ntfy topic",
              name: topic.address,
              row: PLUGIN,
              zones: NO_ZONE,
              problem: null,
            },
          ],
    ),
  })),
);

export const ntfyPlugin = ServerPlugin.make({
  id: PLUGIN,
  name: "ntfy",
  description: "Sends notifications through ntfy.sh or your own ntfy server.",
  tables: { migrations, topics },
  layer: Layer.mergeAll(
    NotificationChannels.addMade(makeChannel()),
    uses,
    Layer.provide(answers(NtfyRpcs), handlers),
  ).pipe(Layer.provide(TopicStoreLive)),
});

export default ntfyPlugin;
