import { fileId, placeKey } from "@loft/domain/FilePlace";
import { FileDraft, fileDraftName } from "@loft/client/files/editing";
import { useDraft } from "@loft/plugin/client/view";
import { StateDot } from "@loft/ui/StateDot";
import { copyText } from "@loft/ui/copying";
import { copyPicture } from "@loft/ui/pictures";
import { later } from "@loft/ui/later";
import * as PosixPath from "@loft/utils/PosixPath";
import { CopyIcon, FileIcon, ImagesIcon } from "lucide-react";

import { useShortcuts } from "@loft/client/commands/context";
import { useEnvironments } from "@loft/client/queries/lists";
import { usePlaceEntries } from "@loft/plugin/web/Entries";
import { useFileEntries } from "#/components/files/useFileEntries.ts";
import { isDrawing, isPicture } from "@loft/client/files/markdownFiles";
import { usePlaces } from "@loft/client/files/usePlaces";
import { fileUrl } from "@loft/client/queries/environmentFiles";
import { placeIn } from "#/components/plugins/usePlaces.tsx";
import { useProject } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps, TabProps } from "#/components/dock/DockTab.ts";
import { InDock } from "#/components/dock/InDock.tsx";
import { PanelBody, useShown } from "#/components/dock/PanelBody.tsx";
import { TabFrame } from "#/components/dock/TabFrame.tsx";
import { arrangeEntries, closeEntry, mentionEntry, useMentionTab } from "#/components/dock/tabMenu.ts";
import { decodeFileTab } from "@loft/client/tabs/tabParams";
import { useCloseTab } from "#/components/dock/useCloseTab.ts";
import { useCloseTabsEntry } from "#/components/dock/useCloseTabs.ts";
import { useReopenEntry } from "#/components/dock/useReopenTab.ts";
import { useDock } from "#/dock/useDock.ts";
import { lineAtTop } from "#/dock/linesAtTop.ts";
import { fileTabId } from "#/dock/opening.ts";

const FileView = later(() => import("#/components/files/FileTab.tsx").then((part) => part.FileTab));

function FilePanel(props: PanelProps) {
  const project = useProject();
  const shown = useShown(props.api);
  return (
    <PanelBody {...props}>
      <FileView project={project} address={decodeFileTab(props.params)} shown={shown} />
    </PanelBody>
  );
}

/** Called by its name, with its folder where another tab has one of the same name. */
function FileTab({ api, dock, params }: TabProps) {
  const { labelOf } = useShortcuts();
  const address = decodeFileTab(params);
  const project = useProject();
  const { places } = usePlaces(project);
  const placeEntries = usePlaceEntries();
  const environments = useEnvironments();
  const mention = useMentionTab({ api, dock });
  const { closeTab } = useCloseTab(dock);
  const closeTabsEntry = useCloseTabsEntry(dock, api.id);
  const reopenEntry = useReopenEntry(dock);
  const entriesOf = useFileEntries();
  const name = PosixPath.name(address.path);
  const [draft] = useDraft(fileDraftName(address), FileDraft);
  const isAlone = useDock(
    dock,
    ({ api: { panels } }) =>
      !panels.some(
        (panel) =>
          panel.id !== api.id &&
          panel.api.component === "file" &&
          PosixPath.name(decodeFileTab(panel.params).path) === name,
      ),
  );
  const place = places.find(({ key }) => key === placeKey(address.place));
  const folder = PosixPath.name(PosixPath.parent(address.path)) || place?.label;
  const fullPath = address.place === null || place === undefined ? address.path : `${place.folder}/${address.path}`;
  const inEnvironment = placeIn(environments, place?.environmentId, fullPath);
  const close = () => {
    closeTab({ api, params });
  };
  return (
    <TabFrame
      api={api}
      dock={dock}
      title={isAlone || folder === undefined ? name : `${name} (${folder})`}
      says={[fullPath, place?.environment].filter((part) => part !== undefined).join(" · ")}
      icon={<FileIcon />}
      dot={draft !== undefined && <StateDot state="not saved" />}
      entries={() => [
        mentionEntry(mention()),
        {
          label: "Copy path",
          icon: CopyIcon,
          onSelect: () => {
            copyText(fullPath);
          },
        },
        (isPicture(address.path) || isDrawing(address.path)) && {
          label: "Copy image",
          icon: ImagesIcon,
          onSelect: () => {
            copyPicture(fileUrl(project.id, address));
          },
        },
        ...entriesOf(address),
        ...(inEnvironment === undefined ? [] : placeEntries({ ...inEnvironment, line: lineAtTop(fileTabId(address)) })),
        ...arrangeEntries(dock, api.id, labelOf("tab.maximize")),
        closeEntry(api, { keys: labelOf("tab.close"), onSelect: close }),
        closeTabsEntry(),
        reopenEntry(),
      ]}
      onClose={close}
    />
  );
}

export const FILE: DockTab = {
  Panel: FilePanel,
  goesOn: true,
  // It is drawn beside its dock, and what plugins do with a file may open tabs there.
  Tab: (props) => (
    <InDock dock={props.dock}>
      <FileTab {...props} />
    </InDock>
  ),
  mention: (params, { projectId, label }) => ({ kind: "file", id: fileId(projectId, decodeFileTab(params)), label }),
};
