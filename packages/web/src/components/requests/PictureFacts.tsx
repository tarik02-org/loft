import { fileUrl } from "@loft/client/queries/environmentFiles";
import { showHidden } from "@loft/domain/hiddenText";
import type { PictureSent } from "@loft/domain/Request";
import { useState } from "react";

/** The pictures that go out with what is done, as they are now. */
export const PictureFacts = ({ of }: { readonly of: ReadonlyArray<PictureSent> }) => (
  <ul aria-label="Pictures" className="grid grid-cols-[repeat(auto-fit,minmax(8rem,1fr))] gap-2">
    {of.map((picture) => (
      <li key={picture.mark} className="grid min-w-0 content-start gap-1">
        <Picture of={picture} />
      </li>
    ))}
  </ul>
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
          <a href={url} target="_blank" rel="noreferrer" className="block size-full">
            <img
              src={url}
              alt={showHidden(name)}
              className="size-full object-contain"
              onError={() => {
                setIsLost(true);
              }}
            />
          </a>
        )}
      </div>
      <p className="truncate text-xs text-muted-foreground">{showHidden(name)}</p>
    </>
  );
}
