import type { ToolResultItem } from "@loft/domain/Thread";
import { easeHeight } from "@loft/ui/foldMotion";
import { onResize } from "@loft/ui/onResize";
import { useLayoutEffect, useRef } from "react";

import { Files } from "#/components/timeline/Files.tsx";

/** The images that a call showed to the agent, below what it said. */
export const SeenImages = ({ images }: { readonly images: ToolResultItem["images"] }) =>
  images !== undefined && <Seen images={images} />;

function Seen({ images }: { readonly images: NonNullable<ToolResultItem["images"]> }) {
  const place = useRef<HTMLDivElement>(null);
  // How high they are is only known once they are here.
  useLayoutEffect(() => {
    const outer = place.current;
    const inner = outer?.firstElementChild;
    if (outer === null || !(inner instanceof HTMLElement)) {
      return undefined;
    }
    let height = inner.offsetHeight;
    return onResize([inner], () => {
      const now = inner.offsetHeight;
      if (now > height + 1) {
        easeHeight(outer, height, { isByItself: true });
      }
      height = now;
    });
  }, []);
  return (
    <div ref={place}>
      <div className="pt-1.5">
        <Files files={images} />
      </div>
    </div>
  );
}
