import { WithoutDatabase } from "@loft/database/testing/WithoutDatabase";
import { credentialRefOf } from "@loft/domain/Credential";
import type { CredentialRef } from "@loft/domain/Credential";
import { PluginId } from "@loft/domain/Plugin";
import { waitForSome, waitUntil } from "@loft/domain/testing/waiting";
import { ZoneId } from "@loft/domain/Zone";
import type { Connections } from "@loft/plugin-chat/contract/Connections";
import { makePlainChats } from "@loft/plugin-chat/testing/plainChats";
import { Others } from "@loft/plugin/Others";
import { Self } from "@loft/plugin/Self";
import type { HookAnswer, PluginHook } from "@loft/plugin/server/Hook";
import { Hooks } from "@loft/plugin/server/Hooks";
import { CredentialMissing, Keychain } from "@loft/plugin/server/Keychain";
import { People } from "@loft/plugin/server/People";
import type { PeopleSource } from "@loft/plugin/server/People";
import { TurnedOff } from "@loft/plugin/server/TurnedOff";
import * as NodeCrypto from "@effect/platform-node/NodeCrypto";
import * as NodeHttpClient from "@effect/platform-node/NodeHttpClient";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Redacted from "effect/Redacted";
import * as Scope from "effect/Scope";

import { connections } from "../src/server/connections.ts";
import { peopleSource } from "../src/server/peopleSource.ts";
import { hook, ReceiversLive } from "../src/server/Receivers.ts";
import type { SentId } from "../src/server/SentStore.ts";
import { sentStoreTest } from "../src/server/SentStoreTest.ts";
import type { SentRow } from "../src/server/SentStoreTest.ts";
import { slackHttpAt } from "../src/server/slackHttp.ts";
import { Workspaces } from "../src/server/Workspaces.ts";
import { WorkspacesLive } from "../src/server/WorkspacesLive.ts";
import { workspaceStoreTest } from "../src/server/WorkspaceStoreTest.ts";
import type { WorkspaceTables } from "../src/server/WorkspaceStoreTest.ts";
import { APP_TOKEN, BOT_TOKEN, SIGNING_SECRET, startSlack } from "../src/testing/fakeSlack.ts";
import type { SaveWorkspace } from "../src/Workspace.ts";

export const ZONE = ZoneId.make(crypto.randomUUID());
const encoded = (text: string) => new TextEncoder().encode(text);

/**
 * Slack in Loft without a server: the plugin as it is, over a table in memory, up to a made-up Slack. Chats of Loft are
 * whoever takes what is heard. A server may end, and others go on over the same table.
 */
export const makeSlackHere = Effect.gen(function* () {
  const slack = yield* startSlack();
  const tables: WorkspaceTables = { workspaces: new Map(), zones: new Set([ZONE]) };
  /** What agents have sent as the person. */
  const sent = new Map<SentId, SentRow>();
  /** The keychain. */
  const secrets = new Map<CredentialRef, string>();
  /** What a person has turned off in the settings. */
  const off = new Set<string>();

  const secretOf = (value: string) =>
    Effect.sync(() => {
      const ref = credentialRefOf(`slack-${secrets.size}`);
      secrets.set(ref, value);
      return ref;
    });

  const startWith = Effect.fnUntraced(function* (hasChats: boolean) {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const chats = makePlainChats();
    const hooks: Array<PluginHook> = [];
    const people: Array<PeopleSource> = [];
    const Loft = Layer.mergeAll(
      Layer.succeed(Self, { id: PluginId.make("slack"), name: "Slack", tell: () => Effect.void }),
      Layer.effect(
        Others,
        Effect.map(Effect.context<Connections>(), (there) => ({
          // SAFETY: chats are all that it asks for.
          follow: (tag, follower) =>
            hasChats ? follower(Context.getUnsafe(there as Context.Context<never>, tag)) : Effect.void,
        })),
      ).pipe(Layer.provide(chats.layer)),
      Layer.succeed(Hooks, {
        add: (one) => Effect.sync(() => void hooks.push(one)),
        addressOf: (name, key) => {
          const path = `/api/hooks/${name}/${key}`;
          return { path, url: `https://loft.example${path}` };
        },
      }),
      Layer.mock(Keychain, {
        read: (ref) =>
          Effect.suspend(() => {
            const token = secrets.get(ref);
            return token === undefined
              ? Effect.fail(new CredentialMissing({ ref, detail: `There is no ${ref}` }))
              : Effect.succeed({ token: Redacted.make(token), username: null, connection: null });
          }),
        seal: (name, secret) => Effect.succeed(encoded(`${name} ${Redacted.value(secret)}`)),
        open: (name, sealed) =>
          Effect.sync(() => {
            const text = new TextDecoder().decode(sealed);
            return text.startsWith(`${name} `)
              ? Option.some(Redacted.make(text.slice(name.length + 1)))
              : Option.none();
          }),
      }),
      Layer.mock(People, { add: (one) => Effect.sync(() => void people.push(one)) }),
      Layer.mock(TurnedOff, {
        has: (row) => Effect.sync(() => off.has(row)),
        forget: (row) => Effect.sync(() => void off.delete(row)),
      }),
      WithoutDatabase,
      NodeCrypto.layer,
      NodeHttpClient.layerUndici,
    );
    const plugin = Layer.mergeAll(hook, connections, peopleSource).pipe(
      Layer.provideMerge(WorkspacesLive),
      Layer.provide([workspaceStoreTest(tables), sentStoreTest(sent)]),
      Layer.provideMerge(ReceiversLive),
      Layer.provideMerge(slackHttpAt(`${slack.origin}/`)),
      Layer.provide(Loft),
    );
    const context = yield* Layer.buildWithScope(Layer.fresh(plugin), scope);
    const addressAt = (key: string) => hooks[0]?.find(key) ?? Effect.undefined;
    return {
      ...Context.get(context, Workspaces),
      chats,
      /** What it knows of people, for whatever looks for them. */
      people: Effect.fromNullishOr(people[0]),
      connection: Effect.sync(() => chats.now.connections[0]).pipe(waitForSome("the workspace among chats")),
      heard: (count: number) =>
        Effect.sync(() => chats.heard.slice()).pipe(waitUntil(`${count} events`, (all) => all.length >= count)),
      /** What Slack sends to an address, signed right: that is for Loft to look at. Nothing if there is no such address. */
      sent: Effect.fnUntraced(function* (key: string, body: object | string): Effect.fn.Return<HookAnswer | undefined> {
        const isForm = typeof body === "string";
        const address = yield* addressAt(key);
        return yield* (
          address?.receive({
            headers: { "content-type": isForm ? "application/x-www-form-urlencoded" : "application/json" },
            query: {},
            body: encoded(isForm ? body : JSON.stringify(body)),
          }) ?? Effect.undefined
        );
      }),
      /** Requests came there that were not signed right, the last of them then. */
      turnedAway: Effect.fnUntraced(function* (key: string, at: number) {
        yield* (yield* addressAt(key))?.refused({ unproven: 1, tooMany: 0, at }) ?? Effect.void;
      }),
      stop: Scope.close(scope, Exit.void),
    };
  });

  const wanted = { id: null, zoneId: ZONE };
  return {
    slack,
    sent,
    secrets,
    off,
    start: startWith(true),
    /** One where the plugin of chats does not run. */
    startWithoutChats: startWith(false),
    secretOf,
    bySocket: Effect.fnUntraced(function* ({ bot = BOT_TOKEN, app = APP_TOKEN } = {}) {
      const hears = { _tag: "Socket" as const, appToken: yield* secretOf(app) };
      return { ...wanted, botToken: yield* secretOf(bot), hears } satisfies SaveWorkspace;
    }),
    byWebhook: (
      botToken: CredentialRef,
      hookKey: string | null = null,
      signingSecret: string | null = SIGNING_SECRET,
    ) =>
      ({
        ...wanted,
        botToken,
        hears: {
          _tag: "Webhook" as const,
          hookKey,
          signingSecret: signingSecret === null ? null : Redacted.make(signingSecret),
        },
      }) satisfies SaveWorkspace,
    /** The socket that is open now, once there is one after so many before. */
    socket: (after = 0) =>
      Effect.sync(() => slack.sockets.slice(after).findLast(({ isOpen }) => isOpen)).pipe(
        waitForSome("a connection to Slack"),
      ),
  };
});
