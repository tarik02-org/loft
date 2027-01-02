import { SourceForms } from "@loft/plugin-automation/contract/SourceForms";
import { Tabs } from "@loft/plugin/client/Tabs";
import { Blocks } from "@loft/plugin/web/Blocks";
import { Commands } from "@loft/plugin/web/Commands";
import { FolderChanges } from "@loft/plugin/web/FolderChanges";
import { FolderWays } from "@loft/plugin/web/FolderWays";
import { Items, makeItemRow } from "@loft/plugin/web/Item";
import { Listed } from "@loft/plugin/web/Listed";
import { Looks } from "@loft/plugin/web/Looks";
import { Mentions } from "@loft/plugin/web/Mentions";
import { Connections } from "@loft/plugin/web/Connections";
import { Suggestions } from "@loft/plugin/web/Suggestions";
import { TabKinds } from "@loft/plugin/web/Tab";
import * as WebPlugin from "@loft/plugin/web/WebPlugin";
import { dialogLater } from "@loft/ui/dialogs";
import { later } from "@loft/ui/later";
import { ListOutline } from "@loft/ui/Outline";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { FolderGit2Icon, FolderDownIcon, GitPullRequestArrowIcon } from "lucide-react";
import { Suspense } from "react";

import { NOTICE } from "../Notice.ts";
import { SEARCH } from "../Search.ts";
import { DO, SEND_COMMENT, SHOW_CHANGES, SHOW_LIST } from "../client/commands.ts";
import { Client } from "../client/coding.ts";
import { REPOSITORY_BEFORE } from "../client/numbers.ts";
import { codingClient } from "../client/plugin.ts";
import { CHANGES_TAB, ITEM, LIST } from "../client/tabs.ts";
import { ACCOUNTS, AccountsKnown, TITLE } from "./AccountsKnown.tsx";
import { CODING_CALL_VIEWS } from "./CallViews.tsx";
import { NoticeLook } from "./NoticeLook.tsx";
import { ChangesIn } from "./ChangesIn.tsx";
import { ChangesControl, CheckoutRows } from "./ThreadCheckouts.tsx";
import { SearchFields } from "./SearchFields.tsx";
import { SuggestNumbers } from "./SuggestNumbers.tsx";
import { ThreadLinkRows, ThreadOpened, ThreadPulls, WakingLink } from "./ThreadLinks.tsx";
import { makeTabs } from "./tabs.tsx";

const Accounts = later(() => import("./Accounts.tsx").then((file) => file.Accounts));
const AddAccount = dialogLater(() => import("./Accounts.tsx").then((file) => file.AddAccount));
const CloneFolder = later(() => import("./CloneFolder.tsx").then((file) => file.CloneFolder));

/** Pull requests, issues and checks in the app: in tabs, beside threads, and accounts in the settings. */
export const codingWebPlugin = WebPlugin.drawn(codingClient, {
  layer: Layer.unwrap(
    Effect.gen(function* () {
      const { inCoding, kinds, mentions } = makeTabs(yield* Client);
      return Layer.mergeAll(
        TabKinds.add(...kinds),
        Mentions.add(...mentions),
        Suggestions.add({
          sign: "#",
          before: REPOSITORY_BEFORE,
          Suggest: (props) => inCoding(<SuggestNumbers {...props} />),
        }),
        Looks.add({ of: "call", views: CODING_CALL_VIEWS }),
        Items.add(
          makeItemRow(NOTICE, ({ data, children }) => (
            <NoticeLook data={data} open={ITEM.at}>
              {children}
            </NoticeLook>
          )),
        ),
        Commands.add({
          command: SHOW_LIST,
          run: () => Effect.flatMap(Tabs, (tabs) => tabs.toggle(LIST.at({}))),
        }),
        Commands.add({
          command: SHOW_CHANGES,
          run: () => Effect.flatMap(Tabs, (tabs) => tabs.toggle(CHANGES_TAB.at({}))),
        }),
        FolderChanges.add({ In: (props) => inCoding(<ChangesIn {...props} />), tab: CHANGES_TAB.at({}) }),
        FolderWays.add({
          label: "Clone…",
          icon: FolderDownIcon,
          body: (props) =>
            inCoding(
              <Suspense fallback={<ListOutline />}>
                <CloneFolder {...props} />
              </Suspense>,
            ),
        }),
        Commands.add({ command: SEND_COMMENT }),
        Commands.add(...Object.values(DO).map((command) => ({ command }))),
        Blocks.add({
          at: "thread.controls",
          body: ({ project }) => inCoding(<ChangesControl projectId={project.id} />),
        }),
        Blocks.add({
          at: "glance",
          id: "checkouts",
          title: "Repositories",
          icon: FolderGit2Icon,
          order: 290,
          body: ({ project }) => inCoding(<CheckoutRows projectId={project.id} />),
        }),
        Blocks.add({
          at: "thread.open",
          body: ({ thread }) => inCoding(<ThreadOpened thread={thread} />),
        }),
        Blocks.add({ at: "thread.row", body: ({ thread }) => inCoding(<ThreadPulls thread={thread} />) }),
        Blocks.add({
          at: "glance",
          id: "pulls",
          title: "Pull requests",
          icon: GitPullRequestArrowIcon,
          order: 400,
          body: ({ thread }) => inCoding(<ThreadLinkRows thread={thread} open={ITEM.at} />),
        }),
        SourceForms.addWhileThere({
          id: SEARCH,
          name: "On a search result",
          Fields: (props) => inCoding(<SearchFields {...props} />),
        }),
        Listed.add({ at: "wakes", Thing: (props) => inCoding(<WakingLink {...props} open={ITEM.at} />) }),
        Connections.add({
          title: TITLE,
          icon: GitPullRequestArrowIcon,
          words: "github gitlab atlassian jira confluence pull requests merge requests issues",
          for: "coding",
          parts: Object.values(ACCOUNTS),
          Known: (props) => inCoding(<AccountsKnown {...props} />),
          Add: (props) => inCoding(<AddAccount {...props} />),
          body: () => inCoding(<Accounts />),
        }),
      );
    }),
  ),
});
export default codingWebPlugin;
