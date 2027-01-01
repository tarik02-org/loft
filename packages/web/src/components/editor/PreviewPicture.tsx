import { Dialog, DialogContent, DialogTitle } from "@loft/ui/dialog";
import { Picture } from "@loft/ui/FileView";
import { cn } from "@loft/ui/utils";
import { useState } from "react";
import type { ReactNode } from "react";

interface PreviewPictureProps {
  readonly name: string;
  readonly url: string;
  readonly className: string;
  readonly children: ReactNode;
  readonly onPreview?: () => void;
}

export function PreviewPicture({ name, url, className, children, onPreview }: PreviewPictureProps) {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        aria-label={`Preview ${name}`}
        aria-haspopup="dialog"
        className={cn(
          "cursor-zoom-in focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset",
          className,
        )}
        onClick={() => {
          onPreview?.();
          setOpen(true);
        }}
      >
        {children}
      </button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="h-full max-w-5xl">
          <DialogTitle className="mx-4 mt-4 truncate pe-10 text-base">{name}</DialogTitle>
          <Picture url={url} name={name} />
        </DialogContent>
      </Dialog>
    </>
  );
}
