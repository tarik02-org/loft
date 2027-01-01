import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { ChatStore } from "./ChatStore.ts";
import { makeConversationStores } from "./storeTest/ConversationTest.ts";
import { makeMessagesStores } from "./storeTest/MessagesTest.ts";
import { makePlacesStores } from "./storeTest/PlacesTest.ts";
import { makeStoreData } from "./storeTest/TablesTest.ts";
import type { Store } from "./storeTest/TablesTest.ts";

const makeChatStoreTest = Effect.sync((): Store => {
  const data = makeStoreData();

  return {
    ...makePlacesStores(data),
    ...makeMessagesStores(data),
    ...makeConversationStores(data),
  };
});

/**
 * `ChatStore` in memory. All rows are of this version, and nobody else writes them. Nothing goes with a thread that is
 * deleted: what the database makes of that, and of two at the same moment, is only in `chatStoreLive.test.ts`.
 */
export const ChatStoreTest = Layer.effect(ChatStore, makeChatStoreTest);
