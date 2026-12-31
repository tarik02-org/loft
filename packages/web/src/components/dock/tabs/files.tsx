import { LABELS } from "#/dock/tabKinds.ts";
import type { FileAddress } from "@loft/domain/FilePlace";
import { later } from "@loft/ui/later";

import { fileInSight } from "#/dock/opening.ts";
import type { Arrangement } from "#/dock/Arrangement.ts";
import { useProject } from "#/components/dock/DockContext.tsx";
import type { DockTab, PanelProps } from "#/components/dock/DockTab.ts";
import { InDock } from "#/components/dock/InDock.tsx";
import { OwnTab } from "#/components/dock/OwnTab.tsx";
import { PanelBody, useShown } from "#/components/dock/PanelBody.tsx";
import { decodeFileTab } from "@loft/client/tabs/tabParams";
import { useDock } from "#/dock/useDock.ts";

const FilesView = later(() => import("#/components/files/FilesPanel.tsx").then((part) => part.FilesPanel));

/** The file that the person sees. */
function shownFile(dock: Arrangement): FileAddress | undefined {
  const panel = fileInSight(dock);
  return panel === undefined ? undefined : decodeFileTab(panel.params);
}

function FilesPanel(props: PanelProps) {
  const project = useProject();
  const shown = useShown(props.api);
  const current = useDock(props.dock, shownFile);
  return (
    <PanelBody {...props}>
      <InDock dock={props.dock}>
        <FilesView project={project} shown={shown} current={current} />
      </InDock>
    </PanelBody>
  );
}

export const FILES: DockTab = {
  Panel: FilesPanel,
  goesOn: true,
  Tab: (props) => <OwnTab {...props} title={LABELS.files.title} icon={<LABELS.files.icon />} />,
  mention: (_params, { projectId }) => ({ kind: "files", id: projectId, label: "files" }),
};
