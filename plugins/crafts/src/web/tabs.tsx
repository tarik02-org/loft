import type { FileAddress } from "@loft/domain/FilePlace";
import type { ProjectId } from "@loft/domain/Project";
import { usePageProperties } from "@loft/plugin/client/known";
import { canPrint, printApart } from "@loft/plugin/kit/PageApart";
import type { Choice, ChoicesProps } from "@loft/plugin/web/Choice";
import { makeTab } from "@loft/plugin/web/Tab";
import type { TabLabel } from "@loft/plugin/web/Tab";
import { useStart } from "@loft/plugin/client/start";
import { Tabs, useTabs } from "@loft/plugin/client/Tabs";
import { saveText } from "@loft/ui/download";
import { later } from "@loft/ui/later";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Elapsed from "@loft/utils/Elapsed";
import { useNow } from "@loft/ui/useNow";
import * as Effect from "effect/Effect";
import { DownloadIcon, PrinterIcon, ShapesIcon } from "lucide-react";
import { useEffect, useEffectEvent, useRef } from "react";
import type { ReactNode } from "react";
import { useStore } from "zustand";

import type { Craft } from "../Craft.ts";
import { useCraft, useCrafts, useSeenPage } from "../client/crafts.ts";
import { asFile, dressIn } from "../dress.ts";
import { CRAFT_TAB } from "../client/tabs.ts";
import { EntriesThere } from "./entries.tsx";
import type { CraftEntriesHere } from "./entries.tsx";

const CraftTab = later(() => import("./CraftTab.tsx").then((file) => file.CraftTab));

type In = (node: ReactNode) => ReactNode;

interface CraftLabelProps {
  readonly others: CraftEntriesHere;
  readonly projectId: ProjectId;
  readonly file: FileAddress;
  readonly children: (label: TabLabel) => ReactNode;
}
function CraftLabel({ others, projectId, file, children }: CraftLabelProps) {
  const added = useStore(others.entries);
  const craft = useCraft(projectId, file);
  const properties = usePageProperties();
  const withPage = useSeenPage(projectId, file);
  const name = PosixPath.name(file.path);
  return (
    <EntriesThere of={added}>
      {(there) =>
        children({
          title: craft?.title ?? name,
          icon: <ShapesIcon className="size-3.5 shrink-0" />,
          entries: () => [
            // Only what an agent has shown is there for others.
            ...(craft === undefined
              ? []
              : there.map((entry) => ({
                  label: entry.label,
                  icon: entry.icon,
                  onSelect: () => {
                    others.asked.setState({ entry, craft, projectId }, true);
                  },
                }))),
            {
              label: "Export as HTML",
              icon: DownloadIcon,
              onSelect: () => {
                withPage((page) => {
                  saveText(asFile(page, properties), name, "text/html");
                });
              },
            },
            canPrint() && {
              label: "Export as PDF…",
              icon: PrinterIcon,
              onSelect: () => {
                withPage((page) => {
                  // Paper is white.
                  printApart(page, dressIn(properties, "light"));
                });
              },
            },
          ],
        })
      }
    </EntriesThere>
  );
}

function CraftChoices({ project, children }: ChoicesProps) {
  const crafts = useCrafts(project.id) ?? [];
  const now = useNow();
  return children(
    crafts.map(({ file, title, shownAt }): Choice => ({
      id: `${file.path} ${shownAt}`,
      title,
      detail: Elapsed.since(shownAt, now),
      words: file.path,
      run: Effect.flatMap(Tabs, (tabs) => tabs.open(CRAFT_TAB.at(file))),
    })),
  );
}

const NONE: ReadonlyArray<Craft> = [];

/** Brings up what an agent shows, while the project is open. */
export function Offering({ projectId }: { readonly projectId: ProjectId }) {
  const crafts = useCrafts(projectId);
  const tabs = useTabs();
  const start = useStart();
  /** When the last one was shown that is no news any more. */
  const known = useRef<number>(undefined);
  const offer = useEffectEvent((all: ReadonlyArray<Craft>) => {
    const before = known.current;
    known.current = Math.max(0, ...all.map(({ shownAt }) => shownAt));
    for (const { file } of before === undefined ? NONE : all.filter(({ shownAt }) => shownAt > before)) {
      start(tabs.offer(CRAFT_TAB.at(file)));
    }
  });
  useEffect(() => {
    if (crafts !== undefined) {
      offer(crafts);
    }
  }, [crafts]);
  return null;
}

/** The tab of a page. */
export const makeCraftTab = (inCrafts: In, others: CraftEntriesHere) =>
  makeTab(CRAFT_TAB, {
    kindLabel: { title: "Crafts", icon: ShapesIcon },
    render: ({ params, project, shown }) => inCrafts(<CraftTab projectId={project.id} file={params} isShown={shown} />),
    Label: ({ params, projectId, children }) =>
      projectId === undefined
        ? children({ title: PosixPath.name(params.path), icon: <ShapesIcon /> })
        : inCrafts(
            <CraftLabel others={others} projectId={projectId} file={params}>
              {children}
            </CraftLabel>,
          ),
    entry: { title: "Crafts", icon: ShapesIcon, Choices: (props) => inCrafts(<CraftChoices {...props} />) },
  });
