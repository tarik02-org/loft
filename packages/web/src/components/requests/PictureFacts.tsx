import { fileUrl } from "@loft/client/queries/environmentFiles";
import { showHidden } from "@loft/domain/hiddenText";
import type { PictureSent } from "@loft/domain/Request";
import { MediaButton, MediaGroup } from "@loft/ui/media";
import { useState } from "react";

/** The pictures that go out with what is done, as they are now. */
export const PictureFacts = ({ of }: { readonly of: ReadonlyArray<PictureSent> }) => (
  <MediaGroup>
    <ul aria-label="Pictures" className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
      {of.map((picture) => (
        <li key={picture.mark} className="grid min-w-0 content-start gap-1">
          <Picture of={picture} />
        </li>
      ))}
    </ul>
  </MediaGroup>
);

function Picture({ of: { name, file } }: { readonly of: PictureSent }) {
  const [isLost, setIsLost] = useState(false);
  const url = file === null ? undefined : fileUrl(file.projectId, file);
  return (
    <>
      <div className="h-40 rounded-lg bg-muted/60 p-2">
        {url === undefined || isLost ? (
          <p className="grid size-full place-items-center text-xs text-muted-foreground">Can&apos;t be shown here</p>
        ) : (
          <MediaButton
            media={{
              id: url,
              kind: "picture",
              url,
              name: showHidden(name),
              openTab: () => {
                window.open(url, "_blank", "noopener,noreferrer");
              },
            }}
            className="block size-full cursor-zoom-in rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <img
              src={url}
              alt={showHidden(name)}
              className="size-full object-contain"
              onError={() => {
                setIsLost(true);
              }}
            />
          </MediaButton>
        )}
      </div>
      <p className="truncate text-xs text-muted-foreground">{showHidden(name)}</p>
    </>
  );
}
