import { useTreeMarks } from "@loft/client/files/treeMarks";
import type { MarksOf } from "@loft/client/files/treeMarks";
import type { ProjectId } from "@loft/domain/Project";
import { PlacesTree } from "@loft/ui/PlacesTree";
import type { ComponentProps } from "react";

import { ChangesIn } from "#/components/plugins/ChangesIn.tsx";

interface MarkedTreeProps extends Omit<ComponentProps<typeof PlacesTree>, "marks"> {
  readonly projectId: ProjectId;
  readonly looked: MarksOf["looked"];
  readonly shown: boolean;
}

/** The tree of files, with what has changed in it as far as anybody knows. */
export const MarkedTree = ({ looked, shown, ...props }: MarkedTreeProps) => (
  <ChangesIn folderIds={looked.flatMap(({ own }) => (own === undefined ? [] : [own.id]))} isWanted={shown}>
    {(changes) => <Marked looked={looked} changes={changes} {...props} />}
  </ChangesIn>
);

function Marked({
  projectId,
  looked,
  changes,
  folders,
  ...props
}: Omit<MarkedTreeProps, "shown"> & Pick<MarksOf, "changes">) {
  return <PlacesTree folders={folders} marks={useTreeMarks(projectId, { looked, changes, folders })} {...props} />;
}
