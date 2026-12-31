import { Keychain } from "@loft/plugin/server/Keychain";
import type { CredentialUser } from "@loft/plugin/server/Keychain";
import { SignIns } from "@loft/plugin/server/SignIns";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";

import { SlackRpcs } from "../SlackRpcs.ts";
import { PLUGIN } from "../Workspace.ts";
import { AccountsLive, accountInstances } from "./AccountsLive.ts";
import { slackServiceAt } from "./accountService.ts";
import { AccountStoreLive } from "./AccountStoreLive.ts";
import { SentStoreLive } from "./SentStoreLive.ts";
import { accountTools } from "./accountTools.ts";
import { connections } from "./connections.ts";
import { handlers } from "./handlers.ts";
import { migrations, topics } from "./migrations.ts";
import { peopleSource } from "./peopleSource.ts";
import { hook, ReceiversLive } from "./Receivers.ts";
import { AT_SLACK, slackHttpAt } from "./slackHttp.ts";
import { Workspaces } from "./Workspaces.ts";
import { WorkspacesLive } from "./WorkspacesLive.ts";
import { WorkspaceStoreLive } from "./WorkspaceStoreLive.ts";
import { onlyIn } from "@loft/domain/Zones";

const secrets = Keychain.addMade(
  Effect.map(Workspaces, ({ list, sealed }) => ({
    sealed: { what: "Signing secrets of Slack", columns: ["workspaces.signing_secret"], list: sealed },
    credentials: Effect.map(list, (all) =>
      all.flatMap(({ id, name, zoneId, botToken, appToken, tokenProblem }) => {
        const user = (credential: CredentialUser["credential"], problem: string | null): CredentialUser => ({
          credential,
          kindName: "Slack workspace",
          name,
          row: id,
          zones: onlyIn(zoneId),
          problem,
        });
        return [user(botToken, tokenProblem), ...(appToken === null ? [] : [user(appToken, null)])];
      }),
    ),
  })),
);

/** Slack at another address is only for tests. */
export const makeSlackPlugin = (slack = AT_SLACK) =>
  ServerPlugin.make({
    id: PLUGIN,
    name: "Slack",
    description:
      "Slack workspaces where Loft is a bot, or that agents read as you. With Chat, you can talk to your agents from there.",
    leaves: "The Slack app stays in each workspace. Its creator can delete it at api.slack.com/apps.",
    tables: { migrations, topics },
    layer: Layer.mergeAll(
      secrets,
      hook,
      connections,
      peopleSource,
      SignIns.add(slackServiceAt(slack)),
      accountInstances,
      accountTools,
      Layer.provide(answers(SlackRpcs), handlers),
    ).pipe(
      Layer.provideMerge(AccountsLive),
      Layer.provide([AccountStoreLive, SentStoreLive]),
      Layer.provideMerge(WorkspacesLive),
      Layer.provideMerge(WorkspaceStoreLive),
      Layer.provideMerge(ReceiversLive),
      Layer.provideMerge(slackHttpAt(slack)),
    ),
  });

/** Workspaces of Slack, of a bot and of the person. It knows nothing of threads of Loft: what is said there goes to `plugins/chat`. */
export const slackPlugin = makeSlackPlugin();

export default slackPlugin;
