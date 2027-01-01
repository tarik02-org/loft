import { WELL, signInAgain } from "@loft/domain/ConnectionStatus";
import type { ConnectionFact, ConnectionState, ConnectionStatus } from "@loft/domain/ConnectionStatus";
import { Connections } from "@loft/plugin-chat/contract/Connections";
import type { ChatChanges, ChatConnection } from "@loft/plugin-chat/contract/Connections";
import { makeListener } from "@loft/plugin-chat/contract/connectionRows";
import { putEach } from "@loft/plugin-chat/contract/putEach";
import { whileThere } from "@loft/plugin/Others";
import { Keychain } from "@loft/plugin/server/Keychain";
import { makeLiveness } from "@loft/plugin/server/Liveness";
import type { ChatHandler } from "effect/chat/ChatHandler";
import type { Handler } from "effect/chat/ChatInteraction";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as HttpClient from "effect/http/HttpClient";
import * as Socket from "effect/socket/Socket";

import { connectionOf, PLUGIN } from "../Workspace.ts";
import type { WorkspaceId } from "../Workspace.ts";
import type { Bot, Told } from "./Bots.ts";
import { makeBot } from "./bot.ts";
import { openSocket, refusalOf } from "./checking.ts";
import { calledIn, mentionOf } from "./mentions.ts";
import { Receivers } from "./Receivers.ts";
import { SlackHttp } from "./slackHttp.ts";
import { listenBySocket } from "./socketMode.ts";
import type { Envelope, Trouble } from "./socketMode.ts";
import { NOT_REACHED, Workspaces } from "./Workspaces.ts";
import { WorkspaceStore } from "./WorkspaceStore.ts";
import type { BySocket, StoredWorkspace } from "./WorkspaceStore.ts";

/** How often Slack is asked whether it still takes the bot's token, which nothing else would tell of. */
const TESTED_EVERY = "1 hour";

const troubleInWords = (trouble: Trouble): { readonly problem: string; readonly needsPerson: boolean } => {
  switch (trouble._tag) {
    case "TurnedOff":
      return { problem: "Socket Mode is turned off in the app's settings in Slack", needsPerson: true };
    case "OtherApp":
      return { problem: "The app-level token and the bot token are of two different apps", needsPerson: true };
    case "Silent":
      return { problem: "Slack does not answer", needsPerson: false };
    case "Failed": {
      if (trouble.error._tag === "CredentialMissing") {
        return { problem: `App-level token: ${trouble.error.message}`, needsPerson: true };
      }
      const refusal = trouble.error._tag === "ChatError" ? refusalOf(trouble.error) : undefined;
      return refusal === undefined
        ? { problem: "Slack can't be reached", needsPerson: false }
        : { problem: `App-level token: ${refusal}`, needsPerson: true };
    }
  }
};

const toldBy = ({ type, payload = null }: Envelope): Told =>
  type === "events_api" ? { _tag: "Event", envelope: payload } : { _tag: "Press", payload };

const stateOf = ({ way, isHeard, problem, needsPerson, tokenProblem }: StoredWorkspace): ConnectionState => {
  if (tokenProblem !== null) {
    return signInAgain(tokenProblem);
  }
  if (isHeard) {
    return WELL;
  }
  const why = problem !== null && needsPerson ? problem : way === "webhook" ? NOT_REACHED : null;
  return why === null
    ? { _tag: "Busy", says: problem === null ? "Connecting" : "Reconnecting" }
    : { _tag: "Broken", says: "Not working", why, needsPerson: true };
};

/** The app is from before. All else goes on, so it is no trouble. */
const REACTIONS: ConnectionFact = {
  name: "Reactions",
  value: {
    _tag: "Text",
    text: "Neither heard nor given. Copy the manifest under “Change…”, put it into the app at api.slack.com/apps under App Manifest, and install the app again.",
    since: null,
  },
};

/** Each workspace as a connection for chats, for as long as somebody has such. */
export const connections = whileThere(
  Connections,
  Layer.effectDiscard(
    Effect.gen(function* () {
      const workspaces = yield* Workspaces;
      const receivers = yield* Receivers;
      const keychain = yield* Keychain;
      const http = yield* SlackHttp;
      // Two at once do no harm: Slack gives each event to only one connection, and what comes twice is known again.
      const listen = yield* makeListener(PLUGIN, yield* WorkspaceStore);
      /** Goes up whenever something else is known of one that this server hears. */
      const news = yield* SubscriptionRef.make(0);
      const isNew = SubscriptionRef.update(news, (count) => count + 1);
      const liveness = makeLiveness<WorkspaceId>(isNew);

      const bySocket = (workspace: BySocket, bot: Bot) =>
        Effect.gen(function* () {
          const takers = yield* Effect.context<ChatHandler | ChatChanges | Handler>();
          const { id, appId, appToken } = workspace;
          return yield* listen(
            id,
            listenBySocket({
              appId,
              open: keychain.read(appToken).pipe(
                Effect.flatMap(({ token }) => openSocket(token)),
                Effect.provideService(HttpClient.HttpClient, http),
              ),
              take: (envelope) =>
                Effect.andThen(liveness.heard(id), Effect.provideContext(bot.take(toldBy(envelope)), takers)),
              connected: Effect.andThen(liveness.up(id), workspaces.heard(id)),
              troubled: Effect.fnUntraced(function* (trouble) {
                const words = troubleInWords(trouble);
                const isLost = trouble._tag === "Failed" && trouble.error._tag === "SocketError" && liveness.isUp(id);
                yield* liveness.down(id, isLost ? "Connection lost" : words.problem);
                yield* workspaces.notHeard(id, words);
                return words.needsPerson;
              }),
            }).pipe(
              Effect.scoped,
              Effect.provide(Socket.layerWebSocketConstructorGlobal),
              Effect.ensuring(liveness.forget(id)),
            ),
          );
        });
      const byWebhook = ({ id }: StoredWorkspace, bot: Bot) =>
        Effect.gen(function* () {
          const takers = yield* Effect.context<ChatHandler | ChatChanges | Handler>();
          yield* receivers.put(id, (told) =>
            Effect.andThen(liveness.heard(id), Effect.provideContext(bot.take(told), takers)),
          );
          return yield* Effect.never;
        });
      const testing = ({ id }: StoredWorkspace, bot: Bot) =>
        bot.test.pipe(
          Effect.matchEffect({
            // What else Slack has said with it may be new.
            onSuccess: () => Effect.andThen(workspaces.setTokenProblem(id, null), isNew),
            onFailure: (error) => {
              const refusal = refusalOf(error);
              // That Slack does not answer says nothing of the token.
              return refusal === undefined ? Effect.void : workspaces.setTokenProblem(id, `Bot token: ${refusal}`);
            },
          }),
          Effect.catchDefect((defect) => Effect.logError("The token of a bot was not tested", { defect })),
          Effect.andThen(Effect.sleep(TESTED_EVERY)),
          Effect.forever,
        );

      /** Only the server that hears it knows more than its state. */
      const statusOf = (workspace: StoredWorkspace, lacksReactions: boolean): ConnectionStatus => {
        const facts = liveness.factsOf(workspace.id, {
          heard: "Last event",
          ...(workspace.way === "socket" ? { up: ["Socket", "Connected"] as const } : {}),
        });
        return { state: stateOf(workspace), facts: lacksReactions ? [...facts, REACTIONS] : facts };
      };

      const put = Effect.fnUntraced(function* (workspace: StoredWorkspace) {
        const { id, name, zoneId } = workspace;
        const bot = yield* makeBot(workspace);
        const { adapter, who, aloneWith, readable, forwarded, notifying, linkTo, atWork, channels, reacting, lacks } =
          bot;
        const connection: ChatConnection = {
          id: connectionOf(workspace),
          name,
          serviceName: "Slack",
          zoneId,
          adapter,
          who,
          aloneWith,
          readable,
          forwarded,
          mention: mentionOf,
          notifying,
          linkTo,
          atWork,
          channels,
          reacting,
          people: { at: { service: PLUGIN, key: id }, calledIn },
          listen: Effect.andThen(
            Effect.forkScoped(testing(workspace, bot)),
            workspace.way === "socket" ? bySocket(workspace, bot) : byWebhook(workspace, bot),
          ),
          status: Stream.zipLatestWith(workspaces.changes, SubscriptionRef.changes(news), (all) =>
            Effect.map(lacks, (missing) => statusOf(all.find((one) => one.id === id) ?? workspace, missing.length > 0)),
          ).pipe(
            Stream.mapEffect((status) => status),
            Stream.changes,
          ),
        };
        yield* Connections.put(connection);
      });

      yield* putEach(workspaces.changes, (workspace) =>
        put(workspace).pipe(
          Effect.catchDefect((defect) => Effect.logError("A workspace of Slack is not there", { defect })),
        ),
      );
    }),
  ),
);
