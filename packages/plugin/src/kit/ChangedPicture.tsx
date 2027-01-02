import type { LfsPointer, LfsPointers } from "@loft/domain/LfsPointer";
import { mimeTypeOf, shownAs } from "@loft/domain/mimeType";
import type { ChangedFile } from "@loft/domain/Repository";
import { Button } from "@loft/ui/button";
import { MediaButton, MediaGroup, Video } from "@loft/ui/media";
import { savePicture } from "@loft/ui/pictures";
import { cn } from "@loft/ui/utils";
import * as FileSize from "@loft/utils/FileSize";
import * as PosixPath from "@loft/utils/PosixPath";
import * as Effect from "effect/Effect";
import { DownloadIcon } from "lucide-react";
import { useRef, useState } from "react";

import { useFork } from "../client/effects.ts";
import { readPictureBytes } from "./pictureBytes.ts";
import type { PictureBytes } from "./pictureBytes.ts";

/** In bytes. A larger picture is not loaded only because somebody goes past it. */
const LARGEST = 20 * 1024 * 1024;
/** What a file that is not shown says of its type: `PDF`. */
const ENDING = /[^.]\.([a-z0-9]{1,8})$/i;
/** So far before it comes in sight it is loaded, in pixels. */
const NEAR = "200px";

/** Where a file is as it was before the changes, and as it is with them. */
export interface ChangedPictures {
  readonly before?: string | undefined;
  readonly now?: string | undefined;
}

interface ChangedPictureProps {
  readonly file: Pick<ChangedFile, "path" | "from" | "kind">;
  readonly pictures: ChangedPictures;
  /** What the repository has in its place, if that is in Git LFS. */
  readonly stored?: LfsPointers | undefined;
}

/**
 * A picture before and after beside each other, or below each other where there is little room. Videos and sounds can be
 * played there, and all else that is no text says its size and can be saved.
 */
export function ChangedPicture({ file: { path, from, kind }, pictures: { before, now }, stored }: ChangedPictureProps) {
  const areBoth = before !== undefined && now !== undefined;

  return (
    <MediaGroup>
      <div className="@container">
        <div className={cn("grid gap-3 p-3", areBoth && "@[36rem]:grid-cols-2")}>
          {before !== undefined && (
            <Side
              key={before}
              url={before}
              path={from ?? path}
              label={kind === "Deleted" ? "Deleted" : "Before"}
              stored={stored?.before}
            />
          )}
          {now !== undefined && (
            <Side
              key={now}
              url={now}
              path={path}
              label={kind === "Added" || kind === "Untracked" ? "Added" : "After"}
              stored={stored?.now}
            />
          )}
        </div>
      </div>
    </MediaGroup>
  );
}

/** Until somebody is about to see it. */
const comesNear = (element: Element | null) =>
  Effect.callback<void>((resume) => {
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some(({ isIntersecting }) => isIntersecting)) {
          resume(Effect.void);
        }
      },
      { rootMargin: NEAR },
    );
    if (element !== null) {
      observer.observe(element);
    }

    return Effect.sync(() => {
      observer.disconnect();
    });
  });

interface SideProps {
  readonly url: string;
  readonly path: string;
  readonly label: string;
  readonly stored: LfsPointer | undefined;
}

function Side({ url, path, label, stored }: SideProps) {
  const box = useRef<HTMLDivElement>(null);
  const [read, setRead] = useState<PictureBytes>();
  const [pixels, setPixels] = useState<string>();
  const [isBroken, setIsBroken] = useState(false);

  useFork(
    () =>
      comesNear(box.current).pipe(
        Effect.andThen(readPictureBytes(url)),
        Effect.tap((answer) =>
          Effect.sync(() => {
            setRead(answer);
          }),
        ),
      ),
    [url],
  );

  const name = PosixPath.name(path);
  const as = shownAs(path);
  const bytes = read?._tag === "There" ? read.bytes : undefined;
  const size = stored?.size ?? bytes;
  const problem =
    read?._tag === "Missing"
      ? read.why
      : stored !== undefined && bytes !== undefined && bytes !== stored.size
        ? "Only its Git LFS pointer is there"
        : as === "picture" && size !== undefined && size > LARGEST
          ? "It is too large to show here"
          : isBroken
            ? `It can't be ${as === "picture" ? "shown as a picture" : "played here"}`
            : undefined;
  const type = as === undefined ? ENDING.exec(name)?.[1]?.toUpperCase() : undefined;
  const media = { id: url, url, name, says: `${label}: ${name}` };
  const facts = [type, pixels, size === undefined ? undefined : FileSize.say(size)].filter(
    (fact) => fact !== undefined,
  );

  return (
    <figure className="grid min-w-0 gap-1.5">
      <div
        ref={box}
        className={cn(
          "flex items-center justify-center overflow-hidden rounded-md border border-border/60 bg-muted/40 p-2",
          as === undefined || as === "sound" ? "h-16" : "h-56",
        )}
      >
        {problem !== undefined ? (
          <p className="px-3 text-center text-xs wrap-anywhere text-muted-foreground">{problem}</p>
        ) : (
          read !== undefined &&
          (as === undefined ? (
            <Button
              size="sm"
              variant="outline"
              aria-label={`Download ${label.toLowerCase()}: ${name}`}
              onClick={() => {
                savePicture({ url, name });
              }}
            >
              <DownloadIcon />
              Download
            </Button>
          ) : as !== "picture" ? (
            <Video
              media={{ ...media, kind: "video" }}
              className={as === "sound" ? "h-12 w-full rounded-sm bg-transparent" : "h-full w-full rounded-sm"}
              onError={() => {
                setIsBroken(true);
              }}
            />
          ) : (
            <MediaButton
              aria-label={`${label}: ${name}`}
              className="flex max-h-full min-h-0 max-w-full cursor-zoom-in items-center justify-center rounded-sm"
              media={{ ...media, kind: "picture" }}
            >
              <img
                src={url}
                alt=""
                className="picture-ground max-h-51 min-h-4 max-w-full min-w-4 object-contain"
                onLoad={({ currentTarget: { naturalWidth, naturalHeight } }) => {
                  // A drawing has no pixels, and browsers make up a size for it.
                  setPixels(mimeTypeOf(path) === "image/svg+xml" ? undefined : `${naturalWidth} × ${naturalHeight}`);
                }}
                onError={() => {
                  setIsBroken(true);
                }}
              />
            </MediaButton>
          ))
        )}
      </div>
      <figcaption className="flex min-h-4 gap-2 text-2xs text-muted-foreground tabular-nums">
        <span className="text-foreground">{label}</span>
        {facts.join(" · ")}
      </figcaption>
    </figure>
  );
}
