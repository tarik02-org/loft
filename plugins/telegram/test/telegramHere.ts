import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { passing, waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { ZoneId } from "@loft/domain/Zone";
import type { ChatConnection, Connections } from "@loft/plugin-chat/contract/Connections";
import { makePlainChats } from "@loft/plugin-chat/testing/plainChats";
import { Others } from "@loft/plugin/Others";
import { Self } from "@loft/plugin/Self";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as ChatThread from "effect/chat/ChatThread";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";

import type { SaveBot } from "../src/Bot.ts";
import { Bots } from "../src/server/Bots.ts";
import { BotsLive } from "../src/server/BotsLive.ts";
import { botStoreTest } from "../src/server/BotStoreTest.ts";
import type { BotTables } from "../src/server/BotStoreTest.ts";
import { connections } from "../src/server/connections.ts";
import { groupStoreTest } from "../src/server/GroupStoreTest.ts";
import type { GroupTables } from "../src/server/GroupStoreTest.ts";
import { messageStoreTest } from "../src/server/MessageStoreTest.ts";
import { TelegramAddress } from "../src/server/telegram.ts";
import { joinedOf, startTelegram, TOKEN } from "../src/testing/fakeTelegram.ts";

const ZONE = ZoneId.make(crypto.randomUUID());
export const at = (id: string | number) => ChatThread.make("telegram", String(id));

/**
 * Telegram in Loft without a server: the plugin as it is, over tables in memory, up to a made-up Telegram. Chats of Loft
 * are whoever takes what is heard. A server may end, and others go on over the same tables.
 */
export const makeTelegramHere = Effect.gen(function* () {
  // Telegram has no time zero.
  yield* TestClock.setTime(Date.UTC(2026, 11, 1));
  const telegram = yield* startTelegram();
  const tables: BotTables & GroupTables = {
    bots: new Map(),
    zones: new Set([ZONE]),
    messages: new Map(),
    groups: new Map(),
  };
  /** The keychain. */
  const secrets = new Map<CredentialRef, string>();
  /** What a person has turned off in the settings. */
  const off = new Set<string>();

  const start = Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const chats = makePlainChats();
    const Loft = Layer.mergeAll(
      Layer.succeed(Self, { id: PluginId.make("telegram"), name: "Telegram", tell: () => Effect.void }),
      Layer.effect(
        Others,
        Effect.map(Effect.context<Connections>(), (there) => ({
          // SAFETY: chats are all that it asks for.
          follow: (tag, follower) => follower(Context.getUnsafe(there as Context.Context<never>, tag)),
        })),
      ).pipe(Layer.provide(chats.layer)),
      Layer.mock(Keychain, {
        read: (ref) =>
          Effect.suspend(() => {
            const token = secrets.get(ref);
            return token === undefined
              ? Effect.fail(new CredentialMissing({ ref, detail: `There is no ${ref}` }))
              : Effect.succeed({ token: Redacted.make(token), username: null, connection: null });
          }),
      }),
      Layer.mock(TurnedOff, { forget: (row) => Effect.sync(() => void off.delete(row)) }),
      WithoutDatabase,
      NodeCrypto.layer,
      NodeHttpClient.layerUndici,
    );
    const plugin = connections.pipe(
      Layer.provideMerge(BotsLive),
      Layer.provide(Layer.mergeAll(botStoreTest(tables), groupStoreTest(tables), messageStoreTest(tables))),
      Layer.provide(Layer.succeed(TelegramAddress, telegram.origin)),
      Layer.provide(Loft),
    );
    const context = yield* Layer.buildWithScope(Layer.fresh(plugin), scope);
    return {
      ...Context.get(context, Bots),
      chats,
      connection: Effect.sync(() => chats.now.connections[0]).pipe(waitForSome("the bot among chats")),
      heard: (count: number) =>
        Effect.sync(() => chats.heard.flatMap((event) => (event._tag === "MessageCreated" ? [event] : []))).pipe(
          // The parts of an album come one by one, and what was not taken is tried again after a while.
          passing("250 millis"),
          waitUntil(`${count} messages`, (all) => all.length >= count),
        ),
      stop: Scope.close(scope, Exit.void),
    };
  });

  return {
    telegram,
    tables,
    secrets,
    off,
    start,
    /** What a person fills in for a bot. */
    wanted: (value = TOKEN) =>
      Effect.sync((): SaveBot => {
        const token = credentialRefOf(`telegram-${secrets.size}`);
        secrets.set(token, value);
        return { id: null, zoneId: ZONE, token, keptDays: 90 };
      }),
    /** The bot is in the group, and the person has said that it may keep what is said there. */
    allowed: Effect.fnUntraced(function* (
      { groups }: Pick<ChatConnection, "groups">,
      group: object & { readonly id: number },
    ) {
      yield* telegram.happens(joinedOf(group));
      yield* (groups?.joined ?? Stream.empty).pipe(
        Stream.takeUntil((all) => all.some(({ thread }) => thread.id === String(group.id))),
        Stream.runDrain,
      );
      yield* groups?.allow(at(group.id), true) ?? Effect.void;
    }),
  };
});
