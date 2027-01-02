import { MediaButton } from "@loft/ui/media";
import { cn } from "@loft/ui/utils";
import type { ReactNode } from "react";

interface PreviewPictureProps {
  readonly name: string;
  readonly url: string;
  readonly className: string;
  readonly children: ReactNode;
  readonly onPreview?: () => void;
}

/** A picture of a message that is being written, as a tile and where its text speaks of it. */
export const PreviewPicture = ({ name, url, className, children, onPreview }: PreviewPictureProps) => (
  <MediaButton
    media={{ id: url, kind: "picture", url, name }}
    aria-label={`Preview ${name}`}
    className={cn("cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset", className)}
    {...(onPreview === undefined ? {} : { onShow: onPreview })}
  >
    {children}
  </MediaButton>
);
