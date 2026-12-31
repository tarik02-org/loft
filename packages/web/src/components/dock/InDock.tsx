import type { CommentedLines } from "@loft/domain/LineComment";
import { mentionsIn } from "@loft/domain/Mention";
import { LINES } from "@loft/plugin/client/lineComments";
import { FolderChanges } from "@loft/plugin/web/FolderChanges";
import { OpenTabsContext } from "@loft/plugin/host/clientContexts";
import { LinesContext } from "@loft/plugin/host/contexts";
import { Services } from "@loft/plugin/host/services";
import { Message, useMessage } from "@loft/plugin/client/Message";
import { Tabs } from "@loft/plugin/client/Tabs";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { useCallback, useMemo } from "react";
import type { ReactNode } from "react";

import { ShowLinesContext } from "#/components/cite/Citation.tsx";
import { composers } from "@loft/client/message/composers";
import {
  closePluginTab,
  isInPluginTab,
  offerPluginTab,
  pluginTabsOf,
  replacePluginTab,
  showDraft,
  showPluginTab,
  togglePluginTab,
} from "#/dock/opening.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { mentionOf, usePlugins } from "#/plugins/plugins.ts";
import { wantedLines } from "#/dock/wanted.ts";
import { useProjectAlone } from "#/components/dock/DockContext.tsx";
import { addedTo } from "@loft/plugin/host/contributed";

/** Puts something into the message that somebody writes, or into that of a new thread, which `open` brings. */
export const intoMessageBy = (open: () => void): Pick<Message["Service"], "mention" | "attach"> => ({
  mention: (mention) =>
    Effect.sync(() => {
      composers.handOver((composer) => {
        composer.insertMention(mention);
      }, open);
    }),
  attach: (capture) =>
    Effect.sync(() => {
      composers.handOver((composer) => {
        composer.attach(capture);
      }, open);
    }),
});

const besideBy = (dock: Arrangement) => () => {
  showDraft(dock);
};

/** What plugins do with the tabs here; `from` is the group whose "+" they are asked from. */
const tabsIn = (dock: Arrangement, from?: string): Tabs["Service"] => ({
  open: (address) =>
    Effect.sync(() => {
      showPluginTab(dock, address, { from });
    }),
  offer: (address) =>
    Effect.sync(() => {
      offerPluginTab(dock, address);
    }),
  close: (address) =>
    Effect.sync(() => {
      closePluginTab(dock, address);
    }),
  replace: (address, next) =>
    Effect.sync(() => {
      replacePluginTab(dock, address, next);
    }),
  isActive: (address) => Effect.sync(() => isInPluginTab(dock, address)),
  toggle: (address, alike) =>
    Effect.sync(() => {
      togglePluginTab(dock, address, alike);
    }),
});

interface InDockProps {
  readonly dock: Arrangement;
  /** The group whose "+" they are asked from. */
  readonly from?: string;
  readonly children: ReactNode;
}

/** Lets components open tabs here, also those of plugins. */
export function InDock({ dock, from, children }: InDockProps) {
  const above = useMessage();
  const { open, lines } = useMemo(
    () => ({
      open: pluginTabsOf(dock),
      lines: { comments: composers.lineCommentsWith(besideBy(dock)), wanted: wantedLines },
    }),
    [dock],
  );
  const services = useMemo(
    () =>
      Context.make(Tabs, tabsIn(dock, from)).pipe(Context.add(Message, { ...above, ...intoMessageBy(besideBy(dock)) })),
    [dock, from, above],
  );
  const { contributed } = usePlugins();
  const project = useProjectAlone();
  const showLines = useCallback(
    (shown: CommentedLines) => {
      const [target] = shown.of._tag === "Mentioned" ? mentionsIn(shown.of.mention) : [];
      const address =
        shown.of._tag === "Repository"
          ? addedTo(contributed, FolderChanges)[0]?.thing.tab
          : target?.plugin === undefined
            ? undefined
            : mentionOf(contributed, target)?.tab(target.id, project.id);
      if (address !== undefined) {
        showPluginTab(dock, address);
        wantedLines.want(LINES, shown);
      }
    },
    [dock, contributed, project.id],
  );
  return (
    <Services add={services}>
      <OpenTabsContext value={open}>
        <LinesContext value={lines}>
          <ShowLinesContext value={showLines}>{children}</ShowLinesContext>
        </LinesContext>
      </OpenTabsContext>
    </Services>
  );
}
