import type { ZoneId } from "@loft/domain/Zone";
import { Connections } from "@loft/plugin-chat/contract/Connections";
import { Chats } from "@loft/plugin-chat/server/Chats";
import { ChatStore } from "@loft/plugin-chat/server/ChatStore";
import { chatPlugin } from "@loft/plugin-chat/server/plugin";
import * as Service from "@loft/plugin-chat/testing/quay";
import { Projects } from "@loft/plugin/server/Projects";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as ChatThread from "effect/chat/ChatThread";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";

import { lettingOut } from "../lettingOut.ts";

export { ANNA, GUEST, ME, QUAY } from "@loft/plugin-chat/testing/quay";

const app = lettingOut([chatPlugin], Effect.all({ chats: Chats, store: ChatStore }), "chats");
/** The plugin, and what lets a test ask it as the app does. */
export const WITH_CHAT = [chatPlugin, app.plugin];
export const chats: Effect.Effect<Chats["Service"]> = Effect.map(app.services, ({ chats: all }) => all);
export const chatStore: Effect.Effect<ChatStore["Service"]> = Effect.map(app.services, ({ store }) => store);

/** Whether the agent still has something to say at a place, or is still to be reminded that it has said nothing there. */
export const isWaitedForAt = Effect.fnUntraced(function* (place: ChatThread.ChatThread) {
  const sql = yield* SqlClient.SqlClient;
  const waiting = yield* sql`
    SELECT 1 FROM plugin_chat.ties t JOIN plugin_chat.talks k USING (thread_id)
    WHERE t.place = ${ChatThread.toString(place)}
      AND (t.awaited IS NOT NULL OR t.owes IS NOT NULL OR k.told_until IS NOT NULL)
  `;
  return waiting.length > 0;
});

interface QuayOptions extends Service.QuayOptions {
  /** Where its connection is, if not in the first zone. */
  readonly zoneId?: () => ZoneId | undefined;
  /** How long after the server its connection is there. */
  readonly comesAfter?: () => Duration.Duration;
}
/** The service with a plugin that adds it, as that of a real one does. */
export const makeQuay = Effect.fn("makeQuay")(function* ({
  zoneId,
  comesAfter = () => Duration.zero,
  ...options
}: QuayOptions = {}) {
  const quay = yield* Service.makeQuay(options);
  return {
    ...quay,
    plugin: ServerPlugin.make({
      id: options.platform ?? "quay",
      name: "Quay",
      description: "",
      uses: [Connections],
      layer: Layer.effectDiscard(
        Effect.gen(function* () {
          const [zone] = yield* (yield* Projects).zones;
          const inZone = zoneId?.() ?? zone?.id;
          if (inZone !== undefined) {
            const scope = yield* Effect.scope;
            yield* Connections.put(quay.connection(inZone)).pipe(
              Scope.provide(scope),
              Effect.delay(comesAfter()),
              Effect.forkScoped,
            );
          }
        }),
      ),
    }),
  };
});
export type Quay = Effect.Success<ReturnType<typeof makeQuay>>;
