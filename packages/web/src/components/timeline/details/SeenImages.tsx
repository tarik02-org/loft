import type { ToolResultItem } from "@loft/domain/Thread";

import { Files } from "#/components/timeline/Files.tsx";

/** The images that a call showed to the agent, below what it said. */
export const SeenImages = ({ images }: { readonly images: ToolResultItem["images"] }) =>
  images !== undefined && (
    <div className="pt-1.5">
      <Files files={images} />
    </div>
  );
