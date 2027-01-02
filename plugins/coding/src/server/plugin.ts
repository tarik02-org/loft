import { Items, readAs } from "@loft/plugin/server/Items";
import { answers } from "@loft/plugin/server/Rpcs";
import * as ServerPlugin from "@loft/plugin/server/ServerPlugin";
import * as Layer from "effect/Layer";

import { CodingRpcs } from "../CodingRpcs.ts";
import { NOTICE } from "../Notice.ts";
import { Adapters } from "../contract/Adapters.ts";
import { aboutThreads } from "./aboutThreads.ts";
import { accountInstances, idleAccounts } from "./accountInstances.ts";
import { Accounts } from "../contract/Accounts.ts";
import { AccountsLive } from "./AccountsLive.ts";
import { AdaptersLive } from "./AdaptersLive.ts";
import { CheckoutChangesLive } from "./CheckoutChangesLive.ts";
import { ClonesLive } from "./ClonesLive.ts";
import { ForgesLive } from "./ForgesLive.ts";
import { LinksLive } from "./LinksLive.ts";
import { LinkStoreLive } from "./LinkStoreLive.ts";
import { MineLive } from "./MineLive.ts";
import { RepositoriesLive } from "./RepositoriesLive.ts";
import { SpokenLive } from "./SpokenLive.ts";
import { StartedRunsLive } from "./StartedRunsLive.ts";
import { handlers } from "./handlers.ts";
import { linked } from "./linked.ts";
import { mentions } from "./mentions.ts";
import { outcomes } from "./outcomes.ts";
import { migrations, topics } from "./migrations.ts";
import { requests } from "./pictures.ts";
import { searching } from "./searching.ts";
import { spokenProjection } from "./spokenProjection.ts";
import { tools } from "./tools.ts";
import { waits } from "./waits.ts";

/** Changes, pull requests, issues and checks, wherever they are. Plugins for each kind of host need this one. */
export const codingPlugin = ServerPlugin.make({
  id: "coding",
  name: "Coding",
  description: "What has changed where threads work, pull requests and issues, and tools for agents.",
  tables: { migrations, topics },
  gives: [Adapters, Accounts],
  layer: Layer.mergeAll(
    mentions,
    accountInstances,
    idleAccounts,
    Items.add(
      readAs(NOTICE, ({ name, url, note, news }) => ({
        notes: note === null ? [] : [note],
        data: { about: name, url, ...news },
      })),
    ),
    spokenProjection,
    searching,
    requests,
    Layer.provide(Layer.mergeAll(tools, waits, aboutThreads, outcomes, linked), [LinkStoreLive, StartedRunsLive]),
    Layer.provide(answers(CodingRpcs), handlers),
  ).pipe(
    Layer.provideMerge(CheckoutChangesLive),
    Layer.provideMerge(ClonesLive),
    Layer.provideMerge(SpokenLive),
    Layer.provideMerge(LinksLive),
    Layer.provideMerge(MineLive),
    Layer.provideMerge(RepositoriesLive),
    Layer.provideMerge(AdaptersLive),
    Layer.provideMerge(AccountsLive),
    Layer.provideMerge(ForgesLive),
  ),
});
export default codingPlugin;
