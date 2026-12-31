import { useViewRef } from "@loft/plugin/client/view";
import { FileView } from "@loft/ui/FileView";
import { Anchor } from "@loft/ui/anchor";

interface PictureTabProps {
  readonly url: string;
  readonly name: string;
}

/** A picture that a text has, as large as there is room for it. */
export function PictureTab({ url, name }: PictureTabProps) {
  const kept = useViewRef("scroll", Anchor);
  return (
    <div className="flex h-full min-w-0 flex-col bg-background">
      <FileView path={name} content={{ _tag: "Picture", url }} kept={kept} />
    </div>
  );
}
