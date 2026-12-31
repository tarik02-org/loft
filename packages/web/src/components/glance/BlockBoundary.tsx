import { Boundary } from "@loft/ui/Boundary";
import type { Broken } from "@loft/ui/Boundary";
import { GlanceRow } from "@loft/ui/glance";
import * as ErrorText from "@loft/utils/ErrorText";
import { TriangleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";

import type { Block } from "#/components/glance/useBlocks.tsx";

interface BlockBoundaryProps {
  readonly block: Pick<Block, "title" | "plugin">;
  readonly children: ReactNode;
}

/** Says of a block that breaks that it did, and keeps the others as they are. A press tries it again. */
export const BlockBoundary = ({ block, children }: BlockBoundaryProps) => (
  <Boundary plugin={block.plugin} instead={(broken) => <BrokenBlock title={block.title} {...broken} />}>
    {children}
  </Boundary>
);

export const BrokenBlock = ({ title, error, retry }: Broken & { readonly title: string }) => (
  <GlanceRow
    icon={<TriangleAlertIcon aria-hidden className="text-warning" />}
    detail="Failed"
    tip={`${ErrorText.of(error)}\nClick to try again`}
    onClick={retry}
  >
    {title}
  </GlanceRow>
);
